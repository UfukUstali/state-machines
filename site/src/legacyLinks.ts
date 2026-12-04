// Where the site's old addresses go: the tour's steps and chapters, and pages since folded into others.
// No React here, so the root test run can load it without the site's own packages.
const STEP_PATHS: Record<string, string> = {
  "1": "/guide/states",
  "2": "/guide/rules",
  "3": "/guide/wiring",
  "4": "/guide/calling",
  "5": "/guide/viewer",
  "6": "/guide/viewer",
  "7": "/guide/viewer",
};

const CHAPTER_PATHS: Record<string, string> = {
  "1": "/",
  "2": "/guide/rules",
  "3": "/guide/rules",
  "4": "/guide/rules",
  "5": "/guide/calling",
};

/** Map old tour/chapter URLs onto the multi-page guide so existing links keep working. */
export function legacyRedirect(pathname: string, hash: string): string | null {
  // The diagrams page's subject lives on the viewer's page.
  if (pathname === "/guide/diagrams") return "/guide/viewer";
  if (pathname === "/example") {
    const exampleStep = hash.match(/^#example-([1-7])$/)?.[1];
    return exampleStep ? STEP_PATHS[exampleStep] : "/guide/states";
  }
  if (pathname === "/") {
    const step = hash.match(/^#step-([1-7])$/)?.[1];
    if (step) return STEP_PATHS[step];
    const chapter = hash.match(/^#chapter-([1-5])$/)?.[1];
    if (chapter) return CHAPTER_PATHS[chapter];
  }
  return null;
}
