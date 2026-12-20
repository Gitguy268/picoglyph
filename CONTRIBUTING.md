# Contributing

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately: see [SECURITY.md](SECURITY.md).

## Problems with a picture or file

Open an [issue](https://github.com/Gitguy268/picoglyph/issues/new/choose) with the browser, the device and the text itself if you can share it. Only attach pictures you made or may share, because an issue is public.

## Making a change

1. Fork the repository and create a branch from `main`.
2. There is nothing to install or build. Start the page with `python3 -m http.server 8796` and open <http://localhost:8796>.
3. Run the tests with Node 25 or newer:

   ```sh
   node --test test/
   ```

4. Open a pull request with the template filled in.

## Rules for the format

Texts are out in the world and can't be updated, so every text made before your change must still open. A new way to store something gets a new kind number in [FORMAT.md](FORMAT.md) and a test. The tests contain a fixed text for that reason; don't regenerate it to make a test pass.
