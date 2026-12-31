// SPDX-License-Identifier: LGPL-2.1-or-later
// Only the local player can remember a tested Ollama tag. A saved choice
// can preselect a name, never issue a request or enable automatic writing.
export function localChoice(desktop) {
    if (location.protocol!=='http:' || !['127.0.0.1','localhost'].includes(location.hostname)) return null;
    if (desktop) return tag=>desktop.postMessage({op:'ollamaChoice',...(tag===undefined?{}:{tag})});
    const key='videobench.preferredOllamaTag';
    return tag=>{
        if (tag==='') localStorage.removeItem(key);
        else if (tag!==undefined) localStorage.setItem(key,tag);
        return localStorage.getItem(key) ?? '';
    };
}
