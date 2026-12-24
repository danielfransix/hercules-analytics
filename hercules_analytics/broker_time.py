"""Convert an explicitly configured broker clock at the native API boundary."""

from datetime import datetime, timedelta, timezone
import math
from zoneinfo import ZoneInfo

SECOND_FIELDS = (
    "time",
    "time_setup",
    "time_done",
    "time_expiration",
    "time_update",
)
MILLISECOND_FIELDS = ("time_msc", "time_setup_msc", "time_done_msc", "time_update_msc")


class PolicyError(ValueError):
    error_type = "policy_error"


class DataUnavailable(RuntimeError):
    error_type = "market_data_unavailable"

    def __init__(self, message, *, error_type=None):
        super().__init__(message)
        if error_type:
            self.error_type = error_type


def _number(value, name, *, nonnegative=False):
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(value)
    ):
        raise PolicyError(f"{name} must be a finite number")
    if nonnegative and value < 0:
        raise PolicyError(f"{name} is outside its valid range")
    return float(value)


def _instant(value):
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(_number(value, "timestamp"), timezone.utc)
    if isinstance(value, str):
        value = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if not isinstance(value, datetime) or value.tzinfo is None:
        raise DataUnavailable("An aware timestamp is required")
    return value.astimezone(timezone.utc)


class AmbiguousBrokerTime(DataUnavailable):
    """A repeated broker wall time has two possible UTC instants."""


class BrokerClock:
    def __init__(self, policy):
        if not isinstance(policy, dict):
            raise PolicyError("Broker clock policy must be a mapping")
        self.basis = policy.get("basis")
        if self.basis == "UTC":
            if set(policy) != {"basis"}:
                raise PolicyError("UTC Broker clock policy accepts only basis")
            self.zone, self.shift = timezone.utc, timedelta(0)
        elif self.basis == "WALL_TIME":
            if set(policy) != {"basis", "timezone", "wall_shift_seconds"}:
                raise PolicyError(
                    "WALL_TIME Broker clock policy requires timezone and wall_shift_seconds"
                )
            if not isinstance(policy["timezone"], str):
                raise PolicyError("Broker clock timezone must be an IANA name")
            self.zone = ZoneInfo(policy["timezone"])
            self.shift = timedelta(
                seconds=_number(policy["wall_shift_seconds"], "broker clock wall shift")
            )
        else:
            raise PolicyError("Broker clock basis must be UTC or WALL_TIME")

    def decode(self, value, *, milliseconds=False):
        """Return a UTC epoch; reject ambiguous/nonexistent source wall times."""
        value = _number(value, "broker timestamp", nonnegative=True)
        if value == 0 or self.basis == "UTC":
            return int(value) if value.is_integer() else value
        scale = 1000 if milliseconds else 1
        wall = _instant(value / scale).replace(tzinfo=None) - self.shift
        candidates = set()
        for fold in (0, 1):
            candidate = wall.replace(tzinfo=self.zone, fold=fold).astimezone(
                timezone.utc
            )
            if candidate.astimezone(self.zone).replace(tzinfo=None) == wall:
                candidates.add(candidate)
        if len(candidates) != 1:
            kind = "ambiguous" if candidates else "nonexistent"
            error_type = AmbiguousBrokerTime if candidates else DataUnavailable
            raise error_type(
                f"Broker timestamp has {kind} wall time {wall.isoformat()} in {self.zone}; authoritative UTC evidence is required"
            )
        converted = next(iter(candidates)).timestamp() * scale
        return round(converted) if value.is_integer() else converted

    def encode(self, value, *, milliseconds=False):
        """Encode a UTC epoch for a broker request; keep zero expiry sentinels."""
        value = _number(value, "UTC broker request timestamp", nonnegative=True)
        if value == 0 or self.basis == "UTC":
            return int(value) if value.is_integer() else value
        scale = 1000 if milliseconds else 1
        wall = (
            _instant(value / scale).astimezone(self.zone).replace(tzinfo=None)
            + self.shift
        )
        encoded = wall.replace(tzinfo=timezone.utc).timestamp() * scale
        return round(encoded) if value.is_integer() else encoded

    def query_time(self, utc_instant):
        """An aware UTC datetime carrying the API's configured numeric time domain."""
        return _instant(self.encode(_instant(utc_instant).timestamp()))

    def query_bounds(self, start, end):
        first, last = self.query_time(start), self.query_time(end)
        if first > last:
            raise DataUnavailable(
                "Broker timestamp query crosses a non-monotonic clock transition"
            )
        # An ambiguous edge cannot establish a complete bounded history window.
        self.decode(first.timestamp())
        self.decode(last.timestamp())
        # Native datetime query bounds have whole-second precision. Cover partial
        # seconds here; consumers apply their exact UTC cutoff to returned ticks.
        return _instant(math.floor(first.timestamp())), _instant(
            math.ceil(last.timestamp())
        )

    def record(self, row, *, strict=True):
        result = dict(row)
        unavailable = {}
        for field in SECOND_FIELDS + MILLISECOND_FIELDS:
            if field in result:
                try:
                    result[field] = self.decode(
                        result[field], milliseconds=field in MILLISECOND_FIELDS
                    )
                except (DataUnavailable, PolicyError) as error:
                    if strict:
                        raise
                    unavailable[field] = {
                        "native_value": row[field],
                        "reason": str(error),
                    }
                    result[field] = None
        if unavailable:
            result["unavailable_timestamps"] = unavailable
        return result
