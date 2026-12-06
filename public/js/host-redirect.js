// The site moved to casasiluminadas.com. workers.dev is not a zone we own, so no Cloudflare
// redirect rule can cover it, and static pages skip the worker: the page sends itself over.
if (location.hostname.endsWith('.workers.dev')) {
  location.replace(`https://casasiluminadas.com${location.pathname}${location.search}${location.hash}`);
}
