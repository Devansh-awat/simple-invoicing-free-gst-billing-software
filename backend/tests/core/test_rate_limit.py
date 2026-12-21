"""Unit tests for the TokenBucket rate limiter."""

from __future__ import annotations

import pytest

from src.core import rate_limit
from src.core.rate_limit import TokenBucket, reset_all_rate_limits


@pytest.fixture
def frozen_clock(monkeypatch: pytest.MonkeyPatch):
    now = [1000.0]
    monkeypatch.setattr(rate_limit, "_clock", lambda: now[0])

    def advance(seconds: float) -> None:
        now[0] += seconds

    return advance


def test_hit_allows_capacity_calls_then_limits(frozen_clock) -> None:
    bucket = TokenBucket(capacity=3, refill_per_second=1.0)

    assert bucket.hit("k1") is False
    assert bucket.hit("k1") is False
    assert bucket.hit("k1") is False
    assert bucket.hit("k1") is True


def test_tokens_refill_after_interval(frozen_clock) -> None:
    bucket = TokenBucket(capacity=2, refill_per_second=0.5)

    assert bucket.hit("k1") is False
    assert bucket.hit("k1") is False
    assert bucket.hit("k1") is True

    # 1 / 0.5 == 2.0 seconds needed for 1 token
    frozen_clock(1.9)
    assert bucket.hit("k1") is True

    frozen_clock(0.1)
    assert bucket.hit("k1") is False
    assert bucket.hit("k1") is True


def test_blocked_does_not_spend_token(frozen_clock) -> None:
    bucket = TokenBucket(capacity=1, refill_per_second=1.0)

    assert bucket.blocked("k1") is False
    assert bucket.blocked("k1") is False

    # Still has its 1 token available
    assert bucket.hit("k1") is False
    assert bucket.blocked("k1") is True

    # Calling blocked() repeatedly does not prevent refill
    frozen_clock(1.0)
    assert bucket.blocked("k1") is False
    assert bucket.hit("k1") is False


def test_limited_key_survives_eviction_at_max_keys(frozen_clock) -> None:
    # capacity=2 so throwaways remain un-limited after 1 hit, while "attacker"
    # is exhausted after 2 hits.
    bucket = TokenBucket(capacity=2, refill_per_second=1.0, max_keys=4)
    assert bucket.hit("attacker") is False
    assert bucket.hit("attacker") is False
    assert bucket.hit("attacker") is True

    for i in range(3):
        assert bucket.hit(f"throwaway-{i}") is False

    # Adding a 5th key triggers _evict; throwaways are not limited so they
    # get evicted, while "attacker" (limited) survives.
    assert bucket.hit("new-key") is False
    assert len(bucket._buckets) < 5
    assert bucket.blocked("attacker") is True
    assert bucket.hit("attacker") is True


def test_reset_and_reset_all_rate_limits_clear_state(frozen_clock) -> None:
    b1 = TokenBucket(capacity=1, refill_per_second=1.0)
    b2 = TokenBucket(capacity=1, refill_per_second=1.0)

    assert b1.hit("k1") is False
    assert b1.hit("k1") is True
    b1.reset()
    assert b1.blocked("k1") is False
    assert b1.hit("k1") is False

    assert b1.hit("k2") is False
    assert b1.hit("k2") is True
    assert b2.hit("k2") is False
    assert b2.hit("k2") is True

    reset_all_rate_limits()
    assert b1.blocked("k2") is False
    assert b2.blocked("k2") is False
    assert b1.hit("k2") is False
    assert b2.hit("k2") is False
