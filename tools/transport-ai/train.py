# SPDX-License-Identifier: LGPL-2.1-or-later
"""Synthetic education control. Nothing is read from the user's media or logs."""
from pathlib import Path
import json
import numpy as np
ROOT = Path(__file__).resolve().parent
rng = np.random.default_rng(1301)
labels = ["localized", "recurrent", "distributed"]


def features(e):
    total = sum(e)
    active = np.flatnonzero(e)
    return [min(1.,np.log2(1 + total)/8), len(active)/96, (active[-1]-active[0])/95,
            max(e)/total, max(np.convolve(e, np.ones(4), "valid"))/total]


def generate(kind):
    if kind == 0:
        width = rng.integers(1, 7)
        first = rng.integers(0, 97-width)
        positions = np.arange(first, first+width)
    elif kind == 1:
        bursts = rng.integers(2, 6)
        centers = np.sort(rng.choice(np.arange(1,95,10),size=bursts,replace=False))
        positions = np.unique(np.concatenate([np.arange(c-1,c+rng.integers(0,3)) for c in centers]))
    else:
        positions = rng.choice(96, size=rng.integers(28,97),replace=False)
    counts = np.zeros(96,dtype=int)
    counts[positions] = 1 + rng.poisson(rng.uniform(1,12),len(positions))
    while sum(counts) < 4:
        counts[rng.choice(positions)] += 1
    return counts


def score(x,params):
    w1,b1,w2,b2 = params
    h = np.maximum(x @ w1+b1,0)
    logits = h @ w2+b2
    q = np.exp(logits-logits.max(-1,keepdims=True))
    return h,logits,q/q.sum(-1,keepdims=True)


def fixture(name,e):
    x = np.array(features(e),dtype=np.float32)
    _,z,p=score(x,params)
    return dict(name=name,packets=96000,errors=e.tolist(),x=x.tolist(),logits=z.tolist(),
                probabilities=p.tolist(),label=labels[np.argmax(p)] if max(p)>=.8 else "uncertain")


def write(name,obj):
    (ROOT/name).write_text(json.dumps(obj,indent=2,allow_nan=False)+'\n')


y=np.repeat(np.arange(3),640)
X=np.array([features(generate(k)) for k in y])
Y=np.eye(3)[y]
params=[rng.normal(0,.4,(5,8)),np.ones(8)*.1,rng.normal(0,.4,(8,3)),np.zeros(3)]
m=[np.zeros_like(v) for v in params]
v=[np.zeros_like(v) for v in params]
for t in range(1,551):
    h,_,p=score(X,params)
    dz=(p-Y)/len(X)
    dh=(dz@params[2].T)*(h>0)
    for i,grad in enumerate([X.T@dh,dh.sum(0),h.T@dz,dz.sum(0)]):
        m[i]=.9*m[i]+.1*grad
        v[i]=.999*v[i]+.001*grad**2
        params[i]-=.025*m[i]/(1-.9**t)/(np.sqrt(v[i]/(1-.999**t))+1e-8)
params=[x.astype(np.float32) for x in params]
model={k:value.flatten().tolist() for k,value in zip(["w1","b1","w2","b2"],params)}
model.update(labels=labels,threshold=.8)
write("model.json",model)
cases=[]
for label,positions in zip(labels,[[27,28,29],[5,6,45,46,78],list(range(0,96,2))]):
    e=np.zeros(96,dtype=int)
    e[positions]=4
    case=fixture(label,e)
    assert case["label"]==label
    cases.append(case)
for width in range(7,33):
    e=np.zeros(96,dtype=int)
    e[20:20+width]=2
    case=fixture("ambiguous",e)
    if case["label"]=="uncertain":
        cases.append(case)
        break
assert len(cases)==4
write("fixtures.json",cases)
for c in cases:
    print(c["name"],c["label"],c["logits"],max(c["probabilities"]))
