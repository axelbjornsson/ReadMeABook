/**
 * Component: Script Redirect Page
 * Documentation: documentation/backend/services/auth.md
 *
 * Builds the small HTML page the auth callbacks return to send the browser on with a
 * JavaScript redirect (cookies are set on the same response). The target URL is written
 * into the script as a JSON string literal with HTML-significant characters escaped, so
 * no character in it (an apostrophe in a username, a `</script>`) can end the string.
 */

/** Serialize a value as a JS literal that is safe inside an inline <script>. */
export function toInlineScriptLiteral(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface ScriptRedirectPage {
  title: string;
  message: string;
  url: string;
  /** Wait before redirecting, so cookies set on this response are stored first. */
  delayMs?: number;
}

export function buildScriptRedirectPage({ title, message, url, delayMs = 0 }: ScriptRedirectPage): string {
  const target = toInlineScriptLiteral(url);
  const redirect = delayMs > 0
    ? `setTimeout(function () { window.location.href = ${target}; }, ${Math.floor(delayMs)});`
    : `window.location.href = ${target};`;
  return `<!DOCTYPE html>
<html>
  <head>
    <title>${escapeHtmlText(title)}</title>
  </head>
  <body>
    <p>${escapeHtmlText(message)}</p>
    <script>
      ${redirect}
    </script>
  </body>
</html>
`;
}
