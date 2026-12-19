import ast
import json
import logging

logger = logging.getLogger(__name__)

MAX_HITS = 50


def parse_filter(text: str) -> dict[str, object]:
    """Read the search filter the browser sends, such as {"term": "rates"}."""
    # literal_eval only reads literals, so a client cannot run code through it.
    value = ast.literal_eval(text)
    if not isinstance(value, dict):
        raise ValueError(f"filter must be a dict, got {text!r}")
    return value


def handle_search(body: bytes, index: dict[str, list[str]]) -> str:
    """Answer one search request with a JSON document."""
    try:
        query = parse_filter(body.decode("utf-8"))
    except (ValueError, SyntaxError) as err:
        logger.exception("rejected search request")
        return json.dumps({"error": str(err)})
    term = str(query.get("term", ""))
    return json.dumps({"hits": index.get(term, [])[:MAX_HITS]})
