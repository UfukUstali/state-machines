// The order open in the playground's viewer, read from the hash the viewer
// routes by (`#/r/<table>/<id>`, each part URI-encoded), or null on any other
// page. A garbled hash is no order, as it's the viewer's home page.
export function openOrder(hash: string): string | null {
  const path = hash.replace(/^#\/?/, "").split("?")[0];
  let parts: string[];
  try {
    parts = path.split("/").map(decodeURIComponent);
  } catch {
    return null;
  }
  return parts[0] === "r" && parts[1] === "orders" && parts[2] ? parts[2] : null;
}
