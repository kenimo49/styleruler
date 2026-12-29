// ページの中で動く関数。最下部までスクロールして遅延描画を出し、先頭に戻す。
export async function scrollThrough() {
  const MAX_STEPS = 100;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const root = document.scrollingElement || document.documentElement;
  for (let i = 0; i < MAX_STEPS && scrollY + innerHeight < root.scrollHeight; i++) {
    const before = scrollY;
    scrollBy({ top: innerHeight, behavior: 'instant' });
    await wait(100);
    if (scrollY === before) break;
  }
  scrollTo({ top: 0, behavior: 'instant' });
  await wait(100);
}
