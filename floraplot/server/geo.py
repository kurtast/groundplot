"""Coordinates and GeoPackage geometry blobs.

Database geometry is EPSG:2955 (NAD83(CSRS) / UTM zone 11N), metres.
Phone GPS arrives as WGS84 lon/lat. pyproj's default WGS84 -> NAD83(CSRS)
transform has no epoch, so treat it as good to about 1-2 m: fine for phone
GPS, not for RTK work (see README).
"""
from __future__ import annotations

import math
import struct
from typing import Optional, Sequence

from pyproj import CRS, Transformer
from shapely import to_wkb
from shapely.geometry import Point, Polygon
from shapely.validation import make_valid

TARGET_EPSG = 2955
_TO_UTM = Transformer.from_crs("EPSG:4326", f"EPSG:{TARGET_EPSG}", always_xy=True)

MAX_PATCH_VERTICES = 200
MIN_PATCH_AREA_M2 = 0.05


def target_crs_wkt() -> str:
    return CRS.from_epsg(TARGET_EPSG).to_wkt()


def valid_lonlat(lon: object, lat: object) -> Optional[tuple[float, float]]:
    """Return (lon, lat) as floats if both are real, in-range numbers, else None."""
    try:
        lo, la = float(lon), float(lat)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    if not (math.isfinite(lo) and math.isfinite(la)):
        return None
    if not (-180.0 <= lo <= 180.0 and -90.0 <= la <= 90.0):
        return None
    return lo, la


def to_utm(lon: float, lat: float) -> tuple[float, float]:
    e, n = _TO_UTM.transform(lon, lat)
    return round(e, 3), round(n, 3)


def outside_zone_11(lon: float) -> bool:
    """UTM zone 11 spans 120W-114W. Points outside still store fine, with more distortion."""
    return not (-120.0 <= lon <= -114.0)


def patch_polygon(coords_lonlat: object) -> Optional[Polygon]:
    """Build a valid EPSG:2955 polygon from [[lon, lat], ...] or return None.

    Raises ValueError for malformed input; returns None when there are too few
    usable vertices or the area is negligible.
    """
    if coords_lonlat in (None, "", []):
        return None
    if not isinstance(coords_lonlat, list):
        raise ValueError("patch outline must be a list of [lon, lat] pairs")
    if len(coords_lonlat) > MAX_PATCH_VERTICES:
        raise ValueError(f"patch outline has more than {MAX_PATCH_VERTICES} corners")
    pts: list[tuple[float, float]] = []
    for pair in coords_lonlat:
        if not isinstance(pair, (list, tuple)) or len(pair) < 2:
            raise ValueError("each patch corner must be [lon, lat]")
        ll = valid_lonlat(pair[0], pair[1])
        if ll is None:
            raise ValueError("patch corner has an invalid lon/lat")
        pts.append(to_utm(*ll))
    if len(pts) < 3:
        return None
    if pts[0] != pts[-1]:
        pts.append(pts[0])
    poly = Polygon(pts)
    if not poly.is_valid:
        fixed = make_valid(poly)
        # a self-crossing walk can come back as a MultiPolygon: keep the biggest piece
        if fixed.geom_type == "MultiPolygon":
            fixed = max(fixed.geoms, key=lambda g: g.area)
        elif fixed.geom_type == "GeometryCollection":
            polys = [g for g in fixed.geoms if g.geom_type == "Polygon"]
            fixed = max(polys, key=lambda g: g.area) if polys else Polygon()
        poly = fixed  # type: ignore[assignment]
    if poly.is_empty or poly.geom_type != "Polygon" or poly.area < MIN_PATCH_AREA_M2:
        return None
    return poly


def gpkg_blob(geom: Point | Polygon, srs_id: int = TARGET_EPSG) -> bytes:
    """Encode a 2D geometry as a GeoPackage binary blob (spec 2.1.3)."""
    wkb = to_wkb(geom, byte_order=1, output_dimension=2)
    if geom.geom_type == "Point":
        flags = 0b0000_0001  # little-endian header, no envelope
        return b"GP" + bytes([0, flags]) + struct.pack("<i", srs_id) + wkb
    minx, miny, maxx, maxy = geom.bounds
    flags = 0b0000_0011  # little-endian, envelope [minx, maxx, miny, maxy]
    return (b"GP" + bytes([0, flags]) + struct.pack("<i", srs_id)
            + struct.pack("<4d", minx, maxx, miny, maxy) + wkb)


def gpkg_blob_xy(blob: Optional[bytes]) -> Optional[tuple[float, float]]:
    """Read x, y back from a point blob we wrote (used by reports and tests)."""
    if not blob or blob[:2] != b"GP":
        return None
    flags = blob[3]
    env = (flags >> 1) & 0b111
    env_len = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}.get(env, 0)
    wkb = blob[8 + env_len:]
    # little-endian WKB point: byte order(1) + type(4) + x(8) + y(8)
    if len(wkb) < 21:
        return None
    x, y = struct.unpack("<2d", wkb[5:21])
    return x, y


def point_blob(easting: float, northing: float) -> bytes:
    return gpkg_blob(Point(easting, northing))


def area_m2(poly: Optional[Polygon]) -> float:
    return round(float(poly.area), 2) if poly is not None else 0.0


def sequence_ok(values: Sequence[object]) -> bool:
    return all(isinstance(v, (int, float)) and math.isfinite(float(v)) for v in values)
