# Savona, 1525

Ricostruzione 3D di Savona intorno al 1525, prima della distruzione della cattedrale di Santa Maria sul Priamàr, con tour narrato. Si apre nel browser: https://mirkodandrea.github.io/savona-1525/

È ricavata da documenti storici per quanto possibile; i dettagli mancanti sono immaginati. Fonti storiche, crediti e ipotesi sono in [FONTI.md](FONTI.md) e nel pannello "Fonti" del sito. La voce narrante è sintetica.

## Modalità Gioca

Per avviare il sito in locale, esegui `pnpm dlx http-server@14.1.1 -a 127.0.0.1 -p 8080 -c-1` dalla cartella del progetto. Apri [localhost:8080](http://127.0.0.1:8080/) in un browser desktop con WebGL 2 e scegli **Gioca**.

Usa **WASD** per muoverti, il mouse per guardare, il clic sinistro per attaccare, il destro per parare, **Spazio** per scattare ed **E** per raccogliere oro, aprire un forziere o terminare la partita al porto. **Esc** mette in pausa.

Raccogli oro dai soldati sconfitti e dai forzieri. Dopo aver raccolto almeno una moneta puoi tornare al punto di partenza al porto e premere **E** per terminare la partita. Il riepilogo mostra l’oro raccolto anche se la salute scende a zero.

Test delle regole di combattimento e del punteggio con `node --test game/combat.test.js`.
