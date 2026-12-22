# Streaming discovery and ordered transforms

Run `npm run prove:graph` after setup to check the [AnTT model](../verification/proofs/Stream.antt).
It models three steps of [watch discovery](../bundle/relink.cjs).

## Sharing a resolution

Within one edit, a natural number identifies a resolution key. The key
includes the importer directory, request and mode. Platform and filesystem
snapshot are fixed for the expansion. The parameter `run` maps each key to
its answer. Natural numbers stand for whole keys and answers, with distinct
values assigned to distinct objects.

A trace starts with an empty cache. A miss computes the answer and records
the pair. A reuse event supplies an answer. To establish `Legal`, a miss
must have no earlier entry and a reuse must refer to a pair already in
the cache. Correctness of the supplied answer is then derived from the
history. Concurrent requests sharing a pending entry are modeled in logical
request order after its response arrives.

- `cache_sound` proves that every recorded answer agrees with `run` for
  the associated key, by induction on the prefix that built the cache.
- `dedup_eq_serial` proves that the entire response list for every legal
  trace equals separate calls on the original keys. This preserves both
  multiplicity and order, including nonadjacent repeated requests.

## Transforming batches

For a fixed transform function, `ordered_eq_serial` proves that concatenating
each batch's transformed list in submission order equals transforming the
concatenated file list. The result covers arbitrary batch sizes, empty
batches and a short final batch. The inductive step uses `serial_append`,
which distributes the transform over concatenation.

## Indexed dependency slots

`slots_eq_named` proves that reading consecutive slots after a helper
prefix produces the same sequence as calling `run` on the original keys.
It allows an arbitrary suffix and repeated keys. It assumes the compiler
put the keys in that order. The theorem does not validate generated getters
or JavaScript interop.

## Assumptions

The [worker pool](../bundle/incremental.cjs) can finish tasks out of order.
The model assumes ordered publication, corresponding to the array returned
by `Promise.all`. It assumes successful deterministic transforms, correct
input partitioning and key construction, and a stable snapshot. It does
not check JavaScript execution, worker liveness, changes during resolution,
the SWC fast path or the operating system.

For a negative control, reverse the order of the two operands in
`ordered (xs ∷ rest) = serial xs ++ ordered rest` in a disposable copy.
The checker rejects the inductive step of `ordered_eq_serial`.
