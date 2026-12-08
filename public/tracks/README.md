# Music library

Put free-licence audio files (`.mp3`, `.ogg`, `.m4a`) in this folder and list them in
`manifest.json`. The app shows the **Library** source once at least one track is listed.
With no tracks it uses the built-in generative lofi engine, which needs no files.

```json
{
  "tracks": [
    {
      "title": "Rainy Window",
      "artist": "Some Artist",
      "license": "CC0 1.0",
      "src": "rainy-window.mp3",
      "sourceUrl": "https://example.com/where-you-downloaded-it"
    }
  ]
}
```

- `src` is a file name in this folder, or an absolute URL (the host must allow CORS).
- `license` and `artist` are shown in the "Now playing" line, so attribution licences
  such as CC BY are satisfied.
- Check each track's licence before adding it. Prefer CC0 / public domain, or CC BY
  with attribution filled in. Avoid "NC" (non-commercial) licences if the app might
  ever be monetised.
- Instrumental tracks without vocals work best for focus.
