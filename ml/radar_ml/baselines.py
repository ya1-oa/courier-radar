"""Statistical models the network has to beat. Each fit returns predict(task) -> rate per hour, or (median, sigma)."""
import warnings

import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import PoissonRegressor, Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler


PRIOR_HOURS = 16  # PRIOR_HOURS[0] in lib-matrix.js


def _trees(loss, n):
    return HistGradientBoostingRegressor(loss=loss, max_iter=60, learning_rate=0.05, max_depth=3, min_samples_leaf=max(5, n // 20), l2_regularization=1.0, random_state=0)


def fit_arrival(train):
    y, m = train.y, train.exposure
    hourly = 60 * y / m
    average = 60 * (y.sum() + 1) / (m.sum() + 60)
    pooled, local, hours = (train.names.index(n) for n in ("pooledRate", "localRate", "localHours"))

    def previous(t):
        # The local count is recovered from the shrunk rate, then given the old prior of one offer in one hour.
        count = t.x[:, local] * (t.x[:, hours] + PRIOR_HOURS) - PRIOR_HOURS * t.x[:, pooled]
        return (np.clip(count, 0, None) + 1) / (t.x[:, hours] + 1)

    linear = make_pipeline(StandardScaler(), PoissonRegressor(alpha=1.0, max_iter=2000))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        linear.fit(train.x, hourly, poissonregressor__sample_weight=m)
    trees = _trees("poisson", len(y)).fit(train.x, hourly, sample_weight=m)
    return {
        "Historical average": lambda t: np.full(len(t), average),
        "Gamma-Poisson, all areas": lambda t: t.x[:, pooled],
        "Gamma-Poisson, local": lambda t: t.base,
        "Previous live model": previous,
        "Poisson regression": lambda t: linear.predict(t.x),
        "Boosted trees": lambda t: np.clip(trees.predict(t.x), 1e-3, None),
    }


def _log_model(train, offset, predict):
    """Median from predict() on the log scale around offset; spread from training residuals."""
    sigma = max(0.1, float(np.sqrt(np.mean((np.log(train.y) - np.log(offset(train)) - predict(train)) ** 2))))
    return lambda t: (offset(t) * np.exp(predict(t)), np.full(len(t), sigma))


def _fit_positive(train, offset, average_name, existing_name):
    target, one = np.log(train.y) - np.log(offset(train)), lambda t: np.ones(len(t))
    centre = float(np.log(train.y).mean())
    ridge = make_pipeline(StandardScaler(), Ridge(alpha=30.0)).fit(train.x, target)
    trees = _trees("squared_error", len(train)).fit(train.x, target)
    return {
        average_name: _log_model(train, one, lambda t: np.full(len(t), centre)),
        existing_name: _log_model(train, offset, lambda t: np.zeros(len(t))),
        "Ridge regression": _log_model(train, offset, lambda t: ridge.predict(t.x)),
        "Boosted trees": _log_model(train, offset, lambda t: trees.predict(t.x)),
    }


def fit_offer(train):
    return _fit_positive(train, lambda t: t.base, "Historical average", "Local average, shrunk")


def fit_duration(train):
    quoted = train.names.index("quotedMinutes")
    models = _fit_positive(train, lambda t: t.base, "Historical average", "Quoted time × your pace")
    models["Uber quoted time"] = _log_model(train, lambda t: t.x[:, quoted], lambda t: np.zeros(len(t)))
    return models


FIT = {"arrival": fit_arrival, "offer": fit_offer, "duration": fit_duration}
# What production uses today. The gate compares against this and against the best baseline.
EXISTING = {"arrival": "Gamma-Poisson, local", "offer": "Local average, shrunk", "duration": "Uber quoted time"}
