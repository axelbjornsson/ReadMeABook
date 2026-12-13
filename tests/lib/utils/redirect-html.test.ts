/**
 * Component: Script Redirect Page Tests
 * Documentation: documentation/backend/services/auth.md
 */

import { describe, expect, it } from 'vitest';
import { buildScriptRedirectPage, toInlineScriptLiteral } from '@/lib/utils/redirect-html';

describe('toInlineScriptLiteral', () => {
  it('round-trips through JSON.parse with HTML-significant characters escaped', () => {
    const value = "o'brien</script><b>&\u2028\u2029";
    const literal = toInlineScriptLiteral(value);

    expect(literal).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(literal)).toBe(value);
  });
});

describe('buildScriptRedirectPage', () => {
  it('writes the target as a JSON string literal and escapes the visible text', () => {
    const html = buildScriptRedirectPage({ title: 'A <b>', message: "it's", url: "/login#x='y'</script>" });

    expect(html).toContain('<title>A &lt;b&gt;</title>');
    expect(html).toContain('<p>it&#39;s</p>');
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    const literal = html.match(/window\.location\.href = ("[^"]*");/)?.[1];
    expect(JSON.parse(literal as string)).toBe("/login#x='y'</script>");
  });

  it('wraps the redirect in a timeout when a delay is given', () => {
    const html = buildScriptRedirectPage({ title: 't', message: 'm', url: '/x', delayMs: 100 });

    expect(html).toContain('setTimeout(function () { window.location.href = "/x"; }, 100);');
  });
});
