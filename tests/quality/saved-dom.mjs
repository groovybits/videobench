// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
export class Element {
    children=[];
    style={setProperty(){}};
    path=[];
    get valueAsNumber(){return Number(this.value);}
    append(child) { this.children.push(child); }
    replaceChildren() { this.children=[]; }
    setAttribute(name,value) { this[name]=value; }
    addEventListener(name,listener) { this[name]=listener; }
    getContext() { return this; }
    beginPath() {}
    clearRect() { this.path=[]; }
    fillRect(...args) { assert.ok(args.every(Number.isFinite)); }
    moveTo(x,y) { this.path.push(['move',x,y]); }
    lineTo(x,y) { this.path.push(['line',x,y]); }
    stroke() {}
    all() { return [this,...this.children.flatMap(child=>child.all())]; }
}
globalThis.document={createElement:()=>new Element()};
