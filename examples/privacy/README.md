# privacy

Keeps a caller's private data away from a commercial frontier model. It hides each private value
behind a placeholder, lets the frontier model answer the cleaned request, and puts the real values
back into the answer as it streams. This page follows one request through the motty; the rules
behind each step are in [ARCHITECTURE.md](../../ARCHITECTURE.md).

## The whole request

The root is one handler. It reads every text a model would see, finds private values in all of it
by pattern, asks a decision model which parts hold more, has a small open-weights model name the
values in those parts only, and calls the frontier model with placeholders in their place.

```mermaid
flowchart TD
  request([Chat request]) --> read{"read every text a model would see<br/>any image, file, audio or provider block?"}
  read -- yes --> unchecked(["Error: unsupported, 400<br/>no model called"])
  read -- no --> patterns["patterns, in code, on all the text<br/>emails, phones, card numbers, IBANs,<br/>IP addresses, keys and tokens"]
  patterns --> chunks{"any text left<br/>once blanks are dropped?"}
  chunks -- no --> replace
  chunks -- yes --> cut["cut into overlapping chunks<br/>of 5,000 to 28,000 tokens"]
  cut --> fits{"chunks and one answer<br/>within 50 calls?"}
  fits -- no --> limit(["Error: limitReached, 400<br/>the frontier model is never called"])
  fits -- yes --> jev["Jev at TypeSafe, every chunk at once<br/>how likely it holds private data"]
  jev -- failed --> refused(["Error: upstreamFailed, 502<br/>the frontier model is never called"])
  jev --> flagged{"any chunk at 0.1 or more?"}
  flagged -- no --> replace
  flagged -- yes --> room{"chunks, flagged chunks and one answer<br/>within 50 calls?"}
  room -- no --> limit
  room -- yes --> detector["detector: gemma-4-26b-a4b-it on Workers AI<br/>flagged chunks only, one call each<br/>names, addresses, phones, identifiers as JSON"]
  detector -- "failed, silent 30 s or no fitting JSON" --> refused
  detector --> replace["replace each value with a placeholder<br/>[EMAIL_1], [PERSON_2], one per value for the whole request"]
  replace --> note{"anything replaced?"}
  note -- yes --> noted["a system note first:<br/>placeholders stand for real values, keep them verbatim"]
  note -- no --> frontier
  noted --> frontier["frontier: claude-sonnet-5-5<br/>with the caller's tools and options"]
  frontier --> restore["restore as it streams<br/>text, reasoning and tool arguments"]
  restore --> sent([Answer sent to the caller])
```

- The texts are the system prompt, every message, earlier tool calls' arguments and every tool
  result, at any depth. A message's `name` is left out, and so are the options that name the end
  user or carry text to the provider: `user`, `safetyIdentifier`, `metadata` and `prediction`.
- Earlier reasoning is left out of the history. Its signature binds the text the model wrote, so
  a redacted copy could not go back signed, and an encrypted copy cannot be checked. The frontier
  model continues as it would after a switch of model family.
- A provider's own data on a part cannot be read, so none of it goes on. An image, a file, audio
  or a provider's own block cannot be checked at all, and the request is refused in words the
  caller can act on before any model is called.
- The patterns run in code on all the text and send it nowhere, so a card number or a key is
  replaced even in a chunk Jev passes over.
- Each text is read once, and the texts are cut into chunks at a line break, or else at a space.
  Each chunk starts 500 characters back into the one before, so a name, an address or a number
  cut by the boundary is whole in the next chunk.
- A chunk is 5,000 tokens, about 20,000 characters of English, while 24 chunks are enough: that
  many still fit the calls if Jev flags every one. Past that, chunks grow to at most 28,000
  tokens, under the 32,000 Jev reads with one question. Jev's tokenizer is not published, so the
  count is an estimate: four ASCII characters to a token, three of another alphabet, and one
  Chinese, Japanese or Korean character.
- Jev reads each chunk as it came, at TypeSafe, and gives the probability that it holds a name,
  an address, a phone number, an email, an identifier, a card or bank number, an IP address or a
  secret. TypeSafe does not train on what it is sent, and offers zero data retention to
  enterprise customers only. A chunk at 0.1 or more goes to the detector, and the rest skip it. A
  value the detector names in one chunk is replaced in every text.
- The detector reads only the flagged chunks, as they came. It runs on Cloudflare Workers AI, and
  on the Hub Cloudflare's gateway keeps no request bodies. It is asked for a schema and told the
  shape in words as well. A value it returns that is not in its chunk, word for word, is dropped.
- Every Jev and detector call counts toward the Hub's 50 calls a request, and one is kept for the
  frontier model. A request with more chunks than fit is refused before Jev, and one where Jev
  flags more than fit is refused before the detector. About a million tokens of English is 36
  chunks, so it is checked when Jev flags at most 13 of them.
- The request fails closed. A Jev or detector call that fails, a detector that goes silent or
  answers with no fitting JSON, refuses the request, so unredacted text never goes on. The error
  says only that the check did not finish, or how many calls it needed, and carries no cause, so
  nothing either model saw reaches the record.

## Placeholders

- A value gets its placeholder where it first appears, in the order of the request, and keeps it
  in every message. Its kind is the one its first finder gave: `EMAIL`, `PHONE`, `CARD`, `IBAN`,
  `IP`, `SECRET`, `PERSON`, `ADDRESS` or `ID`.
- Every value is replaced in one pass, longest first. An email holding a name stays one email,
  and a name found inside it is replaced only where it stands alone.
- A value a pattern found is replaced wherever it occurs, with or without a space around it. A
  value the detector named is replaced unless a Latin letter or digit touches it: `Jane` is
  replaced in `Jane Austen` and not in `Janet`, and `王小明` is replaced in unspaced Chinese.
- Matching is exact, letter case included. The same card number written once with spaces and
  once without is two values with two placeholders.
- A placeholder the caller wrote, such as `[EMAIL_1]` in a template, keeps its meaning: the motty
  numbers its own past it, and never swaps it back.
- The map from placeholder to value lives in the handler for one request. It is never stored,
  logged, given to `think` or put in an error.

## Restoring the answer

- A placeholder can arrive split between two chunks, so the end of each text that could still
  grow into one is held back, and only that. It is sent once the next chunk shows what it is, or
  when the block ends, the stream ends or anything else arrives.
- A function tool's arguments are JSON, so a value goes into them escaped. So does a value in
  text when the caller asked for JSON. An address with a line break stays valid JSON. A custom
  tool takes free text, and gets the value as it is.
- The fragments of two tool calls may interleave, so each call holds its own tail until its next
  fragment, its end or anything that is not a tool call.
- A placeholder the frontier model made up, one never assigned, is left as it is.

## Tools

Tools belong to the caller's agent, so the motty runs none. Their declarations, the tool choice
and the caller's output schema go to the frontier model as sent, and the tool calls it makes go
back to the caller with the real values in their arguments.

## Where the numbers come from

The detector, the answering model, how long the detector may stay silent and Jev's probability at
which a chunk is flagged are settings. The detectors a host may pick are the open-weights models
the Hub serves on Workers AI, and the answerers the frontier models. Jev, the chunk sizes, the
overlap, the calls and the patterns are fixed in the code.

The tests run every branch above with scripted models. The local server serves the motty on this
machine with your own OpenAI, Anthropic, TypeSafe and Cloudflare keys, and reaches the detectors
through Workers AI's own API.
