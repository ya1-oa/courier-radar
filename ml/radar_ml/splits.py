"""Chronological splits. A workday is never divided, so stacks, overlapping trips and neighbouring slots stay together."""


def rolling(days, min_train):
    """Yields (past, next day): every prediction is made by a model that saw only earlier workdays."""
    for i in range(min_train, len(days)):
        yield days[:i], [days[i]]


def inner(days, share):
    """Latest part of the past, used for early stopping only."""
    k = max(1, round(len(days) * share))
    return days[:-k], days[-k:]
