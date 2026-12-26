# Lokale Bewegungsvorschau

Die Vorschau vergleicht zwei JPEG-Dateien mit dem Zuschnitt, der Skalierung und der ROI-Maske aus der Bewegungskonfiguration. Die eigenständige HTML-Datei zeigt Grauwertbilder und markiert geänderte Pixel. Zwei Regler helfen beim Abstimmen der Pixeldifferenz und der Bewegungsschwelle.

## Vorschau mit lokalen Testbildern

```bash
node src/motion-preview-cli.js referenz.jpg aktuell.jpg --output vorschau.html
```

Für die lokalen Einstellungen kann Node die vorhandene `.env` zur Laufzeit laden.

```bash
node --env-file=.env src/motion-preview-cli.js referenz.jpg aktuell.jpg --output vorschau.html
```

Die Ausgabedatei wird nur neu angelegt. Sie enthält private Bilddaten und sollte lokal bleiben. Die Vorschau simuliert die Pixelschwelle, Helligkeitsprüfung, Zonen, Bestätigung und Cooldown werden im Browser nicht ausgewertet. Das CLI-Ergebnis enthält zusätzlich die Entscheidung für ein einzelnes Bildpaar mit frischem Ereigniszustand.

## Kameratest ohne Bilddateien

```bash
node --env-file=.env src/motion-preview-cli.js --camera
```

Der Test ruft zwei Reolink-Snapshots ab und vergleicht sie im Arbeitsspeicher. Er schreibt keine Bilder oder Konfigurationswerte und versendet keine Nachrichten. Die Ausgabe enthält nur Bildabmessungen, Score und Entscheidungsgrund. Andere Kameratypen werden derzeit nicht unterstützt.

## Test

```bash
node --test test/motion-preview.test.js
```
