// SPDX-License-Identifier: LGPL-2.1-or-later
// Express the panel the operator wants, independently of its platform default.
'use strict';

async function advanced(page) {
    const panel=page.locator('#delivery-options');
    if(!await panel.evaluate(el=>el.open)) await page.locator('#delivery-mode').click();
    await page.locator('#delivery-preset').waitFor();
}
async function quick(page) {
    const simple=page.locator('#encoder-simple');
    if(await simple.isVisible()) await simple.click();
    await page.locator('#delivery-preset').waitFor({state:'hidden'});
}
async function external(page,group) {
    await advanced(page);
    const panel=page.locator('#delivery-external');
    if(await panel.count()) {
        if(!await panel.evaluate(el=>el.open)) await panel.locator(':scope > summary').click();
        await page.locator('#delivery-panel:not([data-local])').waitFor();
    }
    if(group) {
        // On the Mac the same fields are part of the delivery editor.
        const details=page.locator('#delivery-'+(await panel.count()?'external-':'')+group);
        if(!await details.evaluate(el=>el.open)) await details.locator(':scope > summary').click();
    }
}
module.exports={advanced,quick,external};
