// TapeDeck opens on the library. Reuse Test Signals while browsing several reels.
async function selectReel(page, kind) {
  if (!(await page.locator('#tape-window').isVisible()))
    await page.locator('#show-signals:visible').first().click();
  const toggle = page.locator('#test-tapes-toggle');
  if (!(await page.locator('#demo-kind').isVisible())) await toggle.click();
  await page.locator('#demo-kind').selectOption(kind);
}

// The 23-pair oscillator and edit fixture is the short card on TapeDeck.
module.exports = async page => {
  await selectReel(page, 'card');
  await page.locator('#demo-run').click();
};
module.exports.selectReel = selectReel;
