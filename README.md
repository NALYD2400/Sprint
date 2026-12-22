# Sprint

Superviseur de processus de développement local haute performance — moteur natif Rust (Tauri 2), interface React 19 + Tailwind 4.

## Fonctionnalités

- **Gestion de projets & serveurs** : démarrez, arrêtez ou redémarrez vos serveurs de dev (`npm run dev`, `cargo run`, `python main.py`...) avec protection contre les doubles clics, détection du stack, branche git et éditeur `.env` intégré. Un arrêt inattendu affiche son code de sortie et donne accès aux logs.
- **Aperçu web** : barre compacte, formats ordinateur/tablette/mobile et comparaison. Le serveur, l’adresse, le format, les dimensions libres et le zoom sont mémorisés.
- **Logs temps réel & Terminal Windows intégré** : choix du serveur par projet pour chaque console, vue divisée multi-panneaux, vrai terminal interactif Windows (`ConPTY` + `xterm.js` : PowerShell 7, Windows PowerShell, CMD, Git Bash), filtrage et historique conservé après l’arrêt. Affichage batché et limité pour les flux volumineux.
- **Télémétrie CPU/RAM** : consommation par serveur (process racine + enfants), rafraîchie toutes les 2 s.
- **Inspecteur de ports TCP** : scan natif via l'API Windows (`GetExtendedTcpTable`), vue groupée par priorité (*Conflits détectés* avec bouton « Libérer et lancer », *Mes projets* avec Aperçu/Logs/Relancer/Arrêter en 1 clic, *Applications*, et *Système Windows* protégé et masqué par défaut).
- **Auto-Restart Anti-Crash** : relance automatique d'un serveur qui plante (max 3 relances / 2 min).
- **Auto-Guard RAM** : redémarrage automatique d'un serveur qui dépasse la limite de mémoire que vous lui fixez (aucune par défaut, max 3 relances / 10 min).
- **Tunnels publics** : partage d'un port local via localtunnel en un clic, process tracké et nettoyé à la fermeture.
- **Palette de commandes** (`Ctrl+K`) : navigation, projets, VS Code, terminaux — entièrement navigable au clavier.
- **Zone de notification Windows** : panneau d’accès rapide dans le thème de Sprint, liste et état des serveurs, lancement/arrêt individuel ou groupé, accès aux logs et aux paramètres. Un double-clic ouvre la fenêtre principale ; Échap ou un clic ailleurs ferme le panneau.
- **Paramètres rationalisés (4 onglets)** : *Interface & accueil*, *Serveurs & système*, *Intégrations & données* et *À propos & aide*, avec navigation fixe, contenu défilant indépendamment et aperçu avant restauration d’une sauvegarde.
- **Apparence & lisibilité** : thèmes clair, sombre ou *Selon Windows*, taille de texte réglable, fond ambiant adaptatif et mode mouvement réduit.
- **Serveur MCP v2 intégré** : pont HTTP local sécurisé (`127.0.0.1` + jeton Bearer par session, sans aucune dépendance externe) exposant **15 outils**, **5 ressources** et **3 prompts** à Claude, Cursor, Antigravity ou VS Code (statut temps réel, logs filtrables, ports, démarrage/arrêt/redémarrage, tunnels et audit de clés `.env` sans jamais exposer de secret), avec repli automatique hors ligne sur `projects.json` et presets 1-clic + bouton *Tester* dans *Paramètres → Intégrations & données*.
- **Diagnostic & stabilité** : journalisation automatique des paniques Rust (`crash.log`) et copie d’un rapport technique anonymisé depuis *Paramètres → Intégrations & données*.
- **Auto-update** : téléchargement des releases GitHub vérifié par SHA-256. Sprint contrôle de nouveau l’empreinte et vérifie la signature Windows avant l’exécution. Les installations non signées restent compatibles avec les releases non signées dont l’empreinte correspond au fichier SHA256SUMS.txt.

## Stack

| Couche | Technologies |
|---|---|
| Backend | Rust, Tauri 2, tokio, sysinfo, netstat2 |
| Frontend | React 19, Vite 8, Tailwind CSS 4 |
| Outils | oxlint, parking_lot |

## Développement

```bash
npm install
npm run tauri dev    # lance l'app en mode développement
```

## Build de production

```bash
npm run tauri build  # produit l'installateur NSIS (dist/ + src-tauri/target)
```

Le build desktop compile l’interface puis teste la lecture des ressources réellement intégrées au contexte Tauri de production avant de créer l’installateur. Un cache compressé illisible bloque le build. Ce contrôle peut aussi être lancé avec `npm run test:embedded` après `npm run build`.

## Vérifications

```bash
npm run lint
npm run test:unit
npm run build
npm run test:ui
npm run test:flows
npm run test:dashboard
npm run test:workspace
cd src-tauri
cargo clippy --all-targets -- -D warnings
cargo test --lib
```

Les tests UI utilisent Playwright avec les mocks IPC officiels de Tauri : ils n’arrêtent aucun processus réel et ne modifient pas votre configuration. Ils démarrent leur propre serveur Vite puis le ferment. Sous Windows, Microsoft Edge est utilisé ; pour Chromium sur un autre système, installez le navigateur avec `npx playwright install chromium`. Les captures et le rapport sont écrits dans `test-results/` (ignoré par Git).

Voir [la revue UI/UX et les corrections](docs/ux-review-2026-10-07.md).
Voir aussi [les améliorations et le nettoyage du code](docs/improvements-2026-10-07.md).
Le [tri des fonctionnalités, paramètres et code du 3 novembre](docs/cleanup-2026-11-03.md) détaille les éléments conservés, regroupés et supprimés.

La version 0.5.12 corrige l’écran noir au démarrage et ajoute un contrôle des ressources intégrées avant la création de l’installateur. Voir [les notes de version](docs/releases/v0.5.12.md).

## Structure

```
src/
  main.jsx
  app/                 # fenêtre : Root, App, coquille, modales globales
  screens/
    home/              # tableau de bord
    projects/          # projets, formulaires, éditeur .env
    preview/           # aperçu web
    ports/             # inspecteur de ports
    terminal/          # logs
    settings/          # paramètres
    tray/              # panneau de la zone de notification
  components/
    layout/            # TitleBar, Sidebar
    modals/            # palette, aide, mise à jour
    ui/                # boutons, toasts, menus, graphiques
  hooks/               # projets, logs, aperçu, raccourcis, métriques, opérations serveur
  lib/                 # Tauri, PTY, actions serveur, préférences, thème
  styles/
mcp/
  server.mjs           # serveur MCP v2 (15 outils, 5 ressources, 3 prompts, pont direct + mode hors ligne)
src-tauri/src/
  lib.rs               # état de l'app, cycle de vie, commandes projets/serveurs
  mcp_bridge.rs        # pont HTTP local 127.0.0.1 sécurisé pour MCP v2 (Bearer + Origin/Host)
  process_manager.rs   # spawn/kill des process + ring buffer logs + streaming
  pty_manager.rs       # sessions ConPTY Windows (PowerShell, CMD, Git Bash)
  system_metrics.rs    # télémétrie CPU/RAM + Auto-Guard RAM
  port_inspector.rs    # scan des ports TCP (API native) + arrêt protégé
  updater.rs           # téléchargement vérifié (SHA-256) et installation des mises à jour
  env_files.rs         # lecture/écriture des fichiers .env
  tunnel.rs            # tunnels localtunnel, un par port, arrêt explicite
  shortcut.rs          # raccourci global d'affichage de la fenêtre
  system.rs            # intégrations Windows, journal crash.log et rapport diagnostic
  config_store.rs      # persistance atomique (tmp + rename, quarantaine)
  project_scanner.rs   # détection de stack + branche git
  project_icons.rs     # extraction des icônes de projets
  project_lock.rs      # verrou inter-processus partagé avec MCP
  tray_menu.rs         # icône et panneau de la zone de notification
```

## Config utilisateur

`%APPDATA%\sprint\projects.json` — écriture atomique (`.tmp` + remplacement) avec sauvegarde de la version précédente (`.bak`). Les fichiers `.env` sont écrits sans copie `.bak` pour ne pas dupliquer de secrets. Les configurations Portly sont migrées au premier lancement. Un fichier corrompu est mis en quarantaine (`projects.corrupt-*.json`) plutôt qu'écrasé.

Sprint et le serveur MCP coordonnent leurs écritures dans le catalogue. Les modifications courantes préservent les autres projets, et le retour dans la fenêtre Sprint actualise la liste.
