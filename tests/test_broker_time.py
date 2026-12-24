from datetime import datetime, timezone
from unittest import TestCase

from hercules_analytics.broker_time import (
    AmbiguousBrokerTime,
    BrokerClock,
    DataUnavailable,
    PolicyError,
)


def utc(value):
    return datetime.fromisoformat(value).astimezone(timezone.utc)


class BrokerClockTest(TestCase):
    def test_utc_epochs_and_native_query_rounding(self):
        clock = BrokerClock({"basis": "UTC"})
        stamp = 1798039800123
        self.assertEqual(clock.decode(stamp, milliseconds=True), stamp)
        self.assertEqual(clock.encode(0), 0)
        self.assertEqual(
            clock.query_bounds(
                "2026-12-23T15:30:00.125Z", "2026-12-23T15:30:01.125Z"
            ),
            (utc("2026-12-23T15:30:00Z"), utc("2026-12-23T15:30:02Z")),
        )
        with self.assertRaises(DataUnavailable):
            clock.query_time(datetime(2026, 12, 23))
        for invalid in (True, float("inf"), -1, None, "1798039800"):
            with self.subTest(invalid=invalid), self.assertRaises(PolicyError):
                clock.decode(invalid)

    def test_shifted_wall_time_round_trip(self):
        clock = BrokerClock(
            {"basis": "WALL_TIME", "timezone": "America/New_York", "wall_shift_seconds": 3600}
        )
        actual = int(utc("2026-12-23T16:30:00Z").timestamp() * 1000) + 123
        native = int(utc("2026-12-23T12:30:00Z").timestamp() * 1000) + 123
        self.assertEqual(clock.encode(actual, milliseconds=True), native)
        self.assertEqual(clock.decode(native, milliseconds=True), actual)
        self.assertEqual(clock.decode(0), 0)

    def test_ambiguous_and_missing_wall_times(self):
        clock = BrokerClock(
            {"basis": "WALL_TIME", "timezone": "America/New_York", "wall_shift_seconds": 0}
        )
        repeated = int(utc("2026-11-01T01:30:00Z").timestamp())
        missing = int(utc("2026-03-08T02:30:00Z").timestamp())
        with self.assertRaises(AmbiguousBrokerTime):
            clock.decode(repeated)
        with self.assertRaisesRegex(DataUnavailable, "nonexistent"):
            clock.decode(missing)
        with self.assertRaisesRegex(DataUnavailable, "non-monotonic"):
            clock.query_bounds("2026-11-01T05:50:00Z", "2026-11-01T06:10:00Z")

        raw = {"time": repeated, "time_expiration": 0, "ticket": "9007199254740993"}
        with self.assertRaises(AmbiguousBrokerTime):
            clock.record(raw)
        decoded = clock.record(raw, strict=False)
        self.assertIsNone(decoded["time"])
        self.assertEqual(decoded["time_expiration"], 0)
        self.assertEqual(decoded["ticket"], raw["ticket"])
        self.assertEqual(decoded["unavailable_timestamps"]["time"]["native_value"], repeated)
        self.assertEqual(raw["time"], repeated)

    def test_clock_policy_is_explicit(self):
        for policy in ({}, None, {"basis": "UTC", "timezone": "UTC"}, {"basis": "WALL_TIME"}):
            with self.subTest(policy=policy), self.assertRaises(PolicyError):
                BrokerClock(policy)
