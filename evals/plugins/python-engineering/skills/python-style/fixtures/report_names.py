# -*- coding: utf-8 -*-
import os
from typing import Dict, List, Optional


def export_name(path):
    """Return the report name of a CSV export file."""
    base = os.path.basename(path)
    return base.rstrip(".csv")


def group_by_owner(paths, owners):
    # type: (List[str], Dict[str, str]) -> Dict[str, List[str]]
    result = dict()
    for p in paths:
        owner = owners.get(export_name(p), "unknown")
        if not owner in result:
            result[owner] = list()
        result[owner].append(p)
    return result


def describe(owner, names, limit=None):
    # type: (str, List[str], Optional[int]) -> str
    if limit != None:
        names = names[:limit]
    return "%s owns %d report(s): %s" % (owner, len(names), ", ".join(names))
