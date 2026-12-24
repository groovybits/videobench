// The 23-pair oscillator and edit fixture is the short card on TapeDeck.
module.exports = async page => {
  await page.locator('#show-tapes:visible, #quick-tapes:visible').first().click();
  await page.locator('#demo-kind').selectOption('card');
  await page.locator('#demo-run').click();
};
