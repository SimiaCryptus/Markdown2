export const SAMPLE = `---
title: Welcome to Markdown2
---
Markdown2 is Markdown with typed, opaque resources. Edit this text and the preview updates as you type.

<<<NOTE type="text/plain" title="A plain text resource"
Everything here is opaque: # not a heading, \`\`\` not a fence.
NOTE

<<<LOGO type="image/svg+xml" title="Logo"
<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="28" fill="teal"/></svg>
LOGO

<<<DATA type="application/json" title="Structured data"
{
  "format": "Markdown2",
  "resources": ["text/plain", "image/svg+xml", "application/json", "image/jpeg"]
}
DATA
`;