# Exact filenames and package-local resolution

Run `npm run prove:graph` after setup. The Rattle proof driver checks
the production [guard](../src/graph_rules.rt) and the
[ordered search model](../verification/proofs/Resolution.antt) together.

## Production contract

[probe_files](../src/main.rt) asks `FileMap.file` for the exact filename
before constructing the platform-specific candidates. The checked
`try_suffixes` function is total. Its two postconditions require the search
to stop on a successful exact lookup and continue on a miss. A matching
directory entry alone does not count as a successful lookup.

## Search model

The model distinguishes an absent spelling from a listed entry whose
canonical lookup fails. A successful lookup carries a canonical path ID.

- `index_preserves_order` proves by induction that filtering out absent
  names and taking the first successful file preserves an ordered search
  for every finite list, including duplicates and broken entries.
- `exact_first_correct` proves that returning the exact match immediately
  and falling back to the indexed candidates on a miss yields the same
  answer as placing the base spelling first in the ordered search.
- `sibling_correct` proves this equivalence also holds when a package
  redirect can replace the entire candidate sequence. Only a request
  with identity policy and a successful exact lookup can return the
  direct sibling. A possible redirect requires the regular resolver.

## Boundary

The proofs assume one stable filesystem snapshot, correct candidate order,
and agreement between the direct lookup and the canonical path ID. The
directory shortcut relies on an already canonical parent, a regular
non-symlink child and an exact spelling. It also relies on the nearest
manifest check correctly excluding browser and react-native object maps.
The model does not verify these filesystem facts, manifest parsing, the
JavaScript producer, the native caller, or ARM64 code generation.
