"""Turn the tagger's per-photo scores into one AI call per observation.

The tagger sends, for each photo, the raw cosine similarity between the photo
and every catalog species. Here we average those over all photos of the same
plant (so 4 angles give one steadier answer, not 4 rows), then:

  probability = softmax(100 x similarity) over the catalog  -> how the top pick
                compares with the other catalog species
  similarity  = the top pick's raw score                     -> is it anything
                in the catalog at all?

The label crews and clients see is plain words, never the raw number:
  Unknown  similarity below the cut-off (probably not in the catalog)
  High / Medium / Low  from the top-1 probability
The cut-offs live in config and should be tuned with `manage.py calibrate`.
"""
from __future__ import annotations

import math
from typing import Iterable


def average_sims(per_photo: Iterable[dict[str, float]]) -> dict[str, float]:
    photos = [p for p in per_photo if p]
    if not photos:
        return {}
    common = set(photos[0])
    for p in photos[1:]:
        common &= set(p)
    return {k: sum(p[k] for p in photos) / len(photos) for k in common}


def softmax(scores: dict[str, float], scale: float = 100.0) -> dict[str, float]:
    if not scores:
        return {}
    m = max(scores.values())
    exps = {k: math.exp(scale * (v - m)) for k, v in scores.items()}
    total = sum(exps.values())
    return {k: v / total for k, v in exps.items()}


def confidence_label(similarity: float, probability: float, *, unknown_similarity: float,
                     high_probability: float, medium_probability: float) -> str:
    if similarity < unknown_similarity:
        return "Unknown"
    if probability >= high_probability:
        return "High"
    if probability >= medium_probability:
        return "Medium"
    return "Low"


def aggregate(per_photo: Iterable[dict[str, float]], species: dict[str, dict], *,
              unknown_similarity: float, high_probability: float, medium_probability: float) -> dict | None:
    """Return the observation-level AI result, or None if nothing usable."""
    sims = {k: v for k, v in average_sims(per_photo).items() if k in species}
    if not sims:
        return None
    probs = softmax(sims)
    ranked = sorted(probs.items(), key=lambda kv: kv[1], reverse=True)
    top3 = [
        {"latin": k, "common": species[k]["common"], "status": species[k]["status"],
         "probability": round(p, 4), "similarity": round(sims[k], 4)}
        for k, p in ranked[:3]
    ]
    best_latin, best_prob = ranked[0]
    best_sim = sims[best_latin]
    label = confidence_label(best_sim, best_prob, unknown_similarity=unknown_similarity,
                             high_probability=high_probability, medium_probability=medium_probability)
    return {
        "latin": best_latin,
        "common": species[best_latin]["common"],
        "status": species[best_latin]["status"],
        "probability": round(best_prob, 4),
        "similarity": round(best_sim, 4),
        "confidence": label,
        "is_unknown": label == "Unknown",
        "top3": top3,
    }
