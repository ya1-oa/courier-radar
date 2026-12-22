"""Compact multi-task network. Every head corrects an existing statistical estimate on the log scale and starts at zero
correction, so an untrained or unsure network reproduces the statistics instead of inventing a forecast."""
import math

import numpy as np
import torch
from torch import nn

from .data import CONTEXT, TASKS


def device():
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def encoder(sizes):
    layers, n = [], CONTEXT
    for k in sizes:
        layers += [nn.Linear(n, k), nn.Tanh()]
        n = k
    return nn.Sequential(*layers)


class RadarNet(nn.Module):
    def __init__(self, widths, config):
        super().__init__()
        sizes = config["encoder"]
        self.shared = config["shared"]
        self.encoders = nn.ModuleDict({k: encoder(sizes) for k in (["shared"] if self.shared else TASKS)})
        self.heads = nn.ModuleDict({k: nn.Sequential(nn.Linear(sizes[-1] + widths[k] - CONTEXT, config["head"]), nn.Tanh(), nn.Linear(config["head"], 1)) for k in TASKS})
        self.log_sigma = nn.ParameterDict({k: nn.Parameter(torch.tensor(math.log(0.5))) for k in ("offer", "duration")})
        for head in self.heads.values():
            nn.init.zeros_(head[-1].weight)
            nn.init.zeros_(head[-1].bias)

    def forward(self, kind, x):
        hidden = self.encoders["shared" if self.shared else kind](x[:, :CONTEXT])
        return self.heads[kind](torch.cat([hidden, x[:, CONTEXT:]], 1)).squeeze(1)


class Scaler:
    def __init__(self, tasks):
        self.mean, self.std = {}, {}
        for k, t in tasks.items():
            self.mean[k], std = t.x.mean(0), t.x.std(0)
            self.std[k] = np.where(std < 1e-6, 1.0, std)

    def __call__(self, kind, x):
        # Clipped so an unusual value cannot push the network far outside what it was trained on.
        return np.clip((x - self.mean[kind]) / self.std[kind], -4, 4)


def tensors(tasks, scaler, dev):
    f = lambda a: torch.tensor(np.asarray(a, dtype=np.float32), device=dev)
    return {k: (f(scaler(k, t.x)), f(t.y), f(np.log(t.base)), f(t.exposure)) for k, t in tasks.items() if len(t)}


def losses(net, batch):
    out = {}
    for k, (x, y, base, minutes) in batch.items():
        raw = net(k, x)
        if k == "arrival":
            # Poisson likelihood over idle minutes. A wait with no offer yet contributes exactly its survival term.
            log_mean = base + raw + torch.log(minutes / 60)
            out[k] = (torch.exp(log_mean) - y * log_mean).mean()
        else:
            s = net.log_sigma[k].clamp(math.log(0.1), math.log(2.0))
            out[k] = (0.5 * ((torch.log(y) - base - raw) / torch.exp(s)) ** 2 + s).mean()
    return out


def fit(train, val, config, seed):
    """One ensemble member with early stopping on the later validation days. Returns the network, scaler and true history."""
    torch.manual_seed(seed)
    dev, scaler = device(), Scaler(train)
    net = RadarNet({k: t.x.shape[1] for k, t in train.items()}, config).to(dev)
    decay = [p for n, p in net.named_parameters() if n.endswith("weight")]
    rest = [p for n, p in net.named_parameters() if not n.endswith("weight")]
    opt = torch.optim.AdamW([{"params": decay, "weight_decay": config["weight_decay"]}, {"params": rest, "weight_decay": 0.0}], lr=config["learning_rate"])
    plan = torch.optim.lr_scheduler.CosineAnnealingLR(opt, config["max_epochs"], eta_min=config["min_learning_rate"])
    a, b = tensors(train, scaler, dev), tensors(val, scaler, dev)
    best, state, wait, history = math.inf, None, 0, []
    for epoch in range(config["max_epochs"] + 1):
        # Epoch 0 is the untouched statistical estimate, so training can also decide to change nothing.
        net.eval()
        with torch.no_grad():
            ta, vb = losses(net, a), losses(net, b)
            score = sum(v.item() for v in vb.values())
        history.append([epoch, sum(v.item() for v in ta.values()), score, opt.param_groups[0]["lr"]])
        if score < best - 1e-5:
            best, wait, state = score, 0, {k: v.detach().cpu().clone() for k, v in net.state_dict().items()}
        else:
            wait += 1
            if wait >= config["patience"]:
                break
        if epoch == config["max_epochs"]:
            break
        net.train()
        opt.zero_grad()
        sum(losses(net, a).values()).backward()
        nn.utils.clip_grad_norm_(net.parameters(), 1.0)
        opt.step()
        plan.step()
    net.load_state_dict(state)
    kept = min(history, key=lambda h: h[2])[0]
    return {"net": net.cpu().eval(), "scaler": scaler, "history": history, "best_epoch": kept, "seed": seed}


def raw(member, kind, x):
    with torch.no_grad():
        z = torch.tensor(member["scaler"](kind, x), dtype=torch.float32)
        return member["net"](kind, z).double().numpy()


def predict(members, kind, task):
    """Ensemble prediction on the log scale plus the spread between members."""
    outs = np.stack([raw(m, kind, task.x) for m in members])
    centre = task.base * np.exp(outs.mean(0))
    if kind == "arrival":
        return centre, outs.std(0)
    sigma = np.mean([math.exp(min(math.log(2.0), max(math.log(0.1), m["net"].log_sigma[kind].item()))) for m in members])
    return centre, outs.std(0), np.full(len(task), sigma)


def parameter_count(net):
    return sum(p.numel() for p in net.parameters())
