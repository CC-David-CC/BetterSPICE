# Pile sorter fixtures

`bc337_like.lib` and `bc337_like.asy` are written for the pile sorter tests (`crates/bs-import/tests/pile.rs`). They
have the same shape as a maker's LTspice model and its symbol: a `.subckt` with `params:` around one `Q` and one inner
`.model NPN(...)` whose values are `{expressions}`, and a `Version 4` symbol with three pins on the corners of the
drawing. They are not copies of a vendor file.

`bomb.zip` is a deflate zip bomb: one entry that unpacks to 65 MiB of spaces from about 64 kB. Its central directory
declares 1 kB, so a reader that trusts the directory passes it and only the unpacked size stops it. It was made with
Python's zipfile and the stored size in the central directory patched; the test that reads it is
`a_zip_bomb_is_refused_by_the_pile_cap`. Nothing extracts it to disk.

Run the tests with `cargo test -p bs-import`.
