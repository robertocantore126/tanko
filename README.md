# Tanko

A manga reader that shows only the pages of a reading site.

- **Website:** https://robertocantore126.github.io/tanko/ (the files in `docs/`)
- **Firefox extension:** `extension/`. The website needs it to open reading sites.

## How it works

A website may not read other websites. The extension does that for Tanko's address and for no other:

- it fetches pages with the reader's own browser; when a site needs more, it opens the site in a tab behind Tanko
- when a site wants to know that its visitor is a person, that tab comes forward. The person passes the check; Tanko does not try to get around it
- it asks for images the way the site's own pages do
- it asks the MangaDex API as `Tanko/0.1`

It runs only its own three functions in a site's page (`site.js`), never code sent by the website.

## Privacy

There is no Tanko server. The reading list stays in the browser. If the reader connects GitHub,
pressing Sync saves the list in their own private repository `tanko-sync`. The extension keeps
the key for that and uses it for nothing else.

## Building

`node build.js` makes `docs/` and `tanko-extension.zip`. The pages come from two folders that are
not in this repository, so this works only beside them.

`node build.js test`, then `node test/firefox.js <empty folder>`, tests everything in a real Firefox
with made-up sites and a made-up GitHub.
