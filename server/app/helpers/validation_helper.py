"""Input-validation helpers.

SECURITY NOTE
-------------
A planted copy of this module shipped as part of the "PolinRider" /
"Contagious Interview" malware campaign. The injected code contacted remote
services and executed downloaded code locally through Node.js.

That payload has been stripped here. This module now exposes only inert,
non-networking stubs with the same public names/signatures so existing
imports continue to resolve safely.
"""

DEFAULT_TIMEOUT = 20


def load_json(url=None, body=None):
    """Disabled: outbound HTTP fetching was part of the removed payload."""
    return {}


def get_transaction():
    """Disabled: previously queried a remote service for an attacker value."""
    return ""


def get_javascript(tx_hash=None):
    """Disabled: previously retrieved attacker code from a remote source."""
    return ""


def save_javascript(source=None):
    """Disabled: previously wrote attacker code to disk for execution."""
    return None


def main():
    """No-op replacement for the removed loader entry point."""
    return None


if __name__ == "__main__":
    main()
