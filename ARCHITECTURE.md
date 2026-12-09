# Architecture — UPX Arène

## Vue d'ensemble

```
 Navigateurs (téléphone / PC)                      Serveur Node.js (1 ou plusieurs instances)
 ┌──────────────────────────┐  HTTPS (REST)  ┌───────────────────────────────────────────┐
 │ pages HTML + JS (public/)│ ─────────────▶ │ Express : /api/auth, /api/admin, /api/...  │──▶ PostgreSQL (Prisma)
 │                          │  WebSocket     │ Socket.IO (adaptateur Redis)               │     joueurs, parties,
 │ /minijeux/<id>/client.js │ ◀────────────▶ │ Moteur de partie ── modules mini-jeux      │     participations, quiz
 └──────────────────────────┘                └───────────────────────────────────────────┘
                                                        │ état des salles, verrous, pub/sub
                                                        ▼
                                                      Redis (Upstash)
```

* **PostgreSQL** garde ce qui doit durer : comptes, parties, participations, questions du quiz, journal.
* **Redis** garde l'état *vivant* des salles (joueurs en jeu, tour en cours, actions) et relaie les messages
  Socket.IO entre instances. Sans `REDIS_URL`, un stockage mémoire équivalent est utilisé (une seule instance).
* **Tous les tirages au sort** (dé, pièce, cartes, portes, nombres…) sont faits par le serveur avec `crypto.randomInt`.

## Dossiers

```
last_war/
├── .github/
│   ├── workflows/             CI/CD : tests, PR (fusion auto), livraison, retour de version, sauvegardes
│   └── pull_request_template.md
├── api/server.js              entrée Vercel (exporte le serveur HTTP)
├── prisma/
│   ├── schema.prisma          tables
│   ├── migrations/            migrations SQL
│   └── seed.js                questions de quiz de départ
├── public/                    pages (HTML/CSS/JS sans build)
│   ├── index.html             connexion / inscription
│   ├── accueil.html           bandeaux Conducteur / VIP du jour, parties ouvertes, mes victoires
│   ├── jeux.html              catégories de jeux, lancement d'une partie (objet, jour J, paramètres)
│   ├── salle.html             salle de jeu (attente, tour, résultats, gagnant)
│   ├── historique.html        désignations à venir (+ modification), parties, journal des désignations, classement
│   ├── admin.html             comptes (mot de passe temporaire, suppression), rangs, questions du quiz (R4, R5, admins), journaux
│   ├── css/style.css
│   └── js/ commun.js (API, session, socket) · salle.js (moteur d'affichage) · ui-jeux.js (composants) · chat.js
├── src/
│   ├── serveur.js             HTTP + Express + Socket.IO (npm start)
│   ├── app.js                 Express : routes, fichiers statiques, erreurs
│   ├── config.js              variables d'environnement
│   ├── db/  prisma.js · stockage.js (Redis ou mémoire + verrous)
│   ├── middleware/auth.js     connexion obligatoire, droits
│   ├── routes/  auth.js · parties.js · admin.js
│   ├── services/ authService.js · permissions.js · journal.js · chatService.js · jour.js (jour de jeu, 3h) · designations.js
│   ├── socket/index.js        événements temps réel
│   ├── moteur/
│   │   ├── moteur.js          ★ moteur de partie commun
│   │   ├── parametres.js      paramètres communs + validation
│   │   ├── departage.js       mort subite (+ departage.client.js)
│   │   └── outils.js          rng sécurisé, ErreurJeu, garderMeilleurs()
│   └── minijeux/
│       ├── index.js           registre (charge automatiquement chaque dossier)
│       ├── categories.js      catégories de la page Jeux + cartes « Bientôt disponible »
│       ├── loup-garou/        jeu de soirée « libre » : logique.js (rôles, nuit/jour, victoire) + serveur.js + client.js
│       └── <id>/serveur.js + client.js   un dossier par mini-jeu (serveur.js contient aussi regles(params), affichées en salle d'attente)
├── scripts/ci/                version.js (calcul de version) · attendre-calme.js · verifier-prod.js
├── docs/CICD.md               mode d'emploi de la pipeline
└── tests/  minijeux.test.js · permissions.test.js · jour.test.js · loup-garou.test.js (unitaires) · integration/ (API, droits, désignations, chat, loup-garou)
            charge.js + strategies.js (100 joueurs simulés) · nettoyer-bots.js
```

## Tables (Prisma)

| Table | Champs principaux |
|---|---|
| `joueurs` | pseudo (unique), pseudoNormalise (unique, insensible à la casse), motDePasseHash (bcrypt), rang R1–R5 (R1 par défaut), rôle JOUEUR/ADMIN/SUPER_ADMIN, actif, dateInscription, derniereConnexion, **doitChangerMdp** (mot de passe temporaire), **supprimeLe** + **pseudoSupprime** (compte supprimé : la ligne reste pour l'historique, le pseudo est libéré) |
| `parties` | code de salle, miniJeu, **objet** (CONDUCTEUR / VIP du train / AMUSEMENT « Pour s'amuser ») + **dateObjet** (jour J ; vide pour « Pour s'amuser » et les anciennes parties), parametres (JSON), statut ATTENTE/EN_COURS/TERMINEE/ANNULEE, dates, organisateur, nbParticipants, nbTours, gagnant (vide pour un jeu d'équipe), **resultat** (Loup-Garou : camp gagnant + noms des gagnants) |
| `designations` | objet (CONDUCTEUR / VIP), jour, joueur (vide = « Non désigné »), mode PARTIE / MANUELLE / SUPPRESSION, partie, auteur, ancienPseudo, **active**, remplaceeLe — une ligne par changement ; la ligne active d'un (objet, jour) est la désignation en vigueur |
| `participations` | joueur, partie, tourAtteint, positionFinale (1 = gagnant, ex aequo partagés) |
| `questions_quiz` | catégorie, question, choix[], bonneReponse, active |
| `journaux` | date, auteur, action, détails (rangs, blocages, suppressions…) |

## Rôles et droits (vérifiés côté serveur : `src/services/permissions.js`)

| | R1–R3 | R4 | Admin | R4 admin | R5 (un seul) | Super admin |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Jouer, regarder | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Lancer un jeu « Pour s'amuser » et mener **sa** salle | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Lancer pour le Conducteur / VIP, mener toutes les salles | | ✅ | ✅ | ✅ | ✅ | ✅ |
| Modifier / retirer un Conducteur ou un VIP à la main | | ✅ | ✅ | ✅ | ✅ | ✅ |
| Mot de passe temporaire, supprimer un compte (voir ci-dessous) | | ✅ | ✅ | ✅ | ✅ | ✅ |
| Questions du quiz (ajouter, modifier, supprimer) | | ✅ | ✅ | ✅ | ✅ | ✅ |
| Rangs R1–R4, bloquer, muet | | | ✅ | ✅ | ✅ | ✅ |
| Nommer / retirer des admins | | | | ✅ | ✅ | ✅ |
| Désigner le R5 (passation) | | | | ✅ | ✅ | ✅ |
| Journaux | | | | | ✅ | ✅ |

Niveaux : super admin (4) > R5 (3, admin ou non) > R4 admin (2) > admin (1) > joueurs (0).
On ne modifie que les comptes d'un niveau **strictement inférieur** au sien, jamais le sien, et on ne peut pas
donner un niveau supérieur au sien. Personne ne peut modifier le super admin. **Un R1 ou un R2 ne peut pas être admin**
(un admin descendu R1/R2 perd le rôle). **Un seul R5 en plus du super admin** (le super admin est R5 lui aussi, ne compte
pas et ne peut jamais être modifié) : le R5 est désigné par un **R4 admin**, le super admin ou le R5 actuel (jamais par
un admin R3) ; c'est une passation, l'ancien R5 redescend R4 (journal `passation_r5`). Un R4 admin ne peut pas
redescendre le R5 directement : seulement en désignant quelqu'un d'autre (`peutDonnerR5`). Un compte bloqué est déconnecté
immédiatement.

**Mot de passe temporaire et suppression de compte** (`peutGererCompte`) suivent leur propre ordre :
super admin > admin > R5 > R4 > membres, toujours sur un compte strictement inférieur et jamais le sien
(un R4 ne touche ni un R5 ni un admin, un R5 ne touche pas un admin). Le membre qui reçoit un mot de passe
temporaire doit le changer avant d'accéder au reste du site (HTTP 403 `changer_mdp`, connexion temps réel refusée).
Journal : `mot_de_passe_temporaire`, `supprimer`, `designation_modifiee`, `designation_retiree`.

## Objet de la partie et désignations Conducteur / VIP

* **Jour de jeu** : un jour commence à **3h00 du matin, heure de Paris**, et finit le lendemain à 2h59
  (`src/services/jour.js`, miroir `LW.aujourdhui()`).
* Au lancement : Conducteur ou VIP + **date du jour J** (aujourd'hui par défaut, jamais passée), ou « Pour s'amuser »
  (aucune désignation, celles enregistrées restent inchangées). Un jeu peut limiter ses objets (`objets: ['AMUSEMENT']`).
* Fin de partie Conducteur / VIP : le gagnant devient la désignation active du (rôle, jour J) et **remplace** la
  précédente (verrou PostgreSQL par rôle et jour). Les anciennes lignes restent : « remplacé », « modifié par … ».
* Bandeaux de l'accueil : la désignation active **du jour en cours** seulement, sinon « Non désigné ».
* Compte supprimé : ses désignations du jour et à venir passent à « Non désigné » (mode SUPPRESSION).
* Code : `src/services/designations.js` ; API `GET /api/designations` (jour en cours), `GET /api/designations/historique`
  (à venir + journal), `PUT /api/designations` (R4 / R5 / admins, `joueurId: null` pour retirer).

## Échanges Socket.IO

Connexion : `transports: ['websocket']`, chemin `/api/socket.io`, jeton JWT dans `auth.token` (ou cookie).
Chaque message client reçoit une réponse `{ ok: true, ... }` ou `{ ok: false, erreur }`.

| Client → serveur | Données | Qui | Effet |
|---|---|---|---|
| `salle:observer` | `{ code }` | tous | rejoint la salle, reçoit l'état complet (sert aussi à la reconnexion) |
| `salle:inscrire` | `{ code }` | tous | s'inscrit en salle d'attente (refusé une fois lancée) |
| `salle:quitter` | `{ code }` | inscrit | quitte la salle d'attente |
| `salle:pret` | `{ code, pret }` | inscrit | se déclare prêt / plus prêt (la partie ne se lance que si tous les inscrits sont prêts) |
| `salle:alerter` | `{ code }` | organisateur, R4/R5/admin | fait sonner l'alerte « la partie va commencer » chez tous (1 fois / 10 s) |
| `salle:exclure` | `{ code, joueurId }` | organisateur, R4/R5/admin | retire quelqu'un **de pas prêt** de la salle d'attente |
| `salle:lancer` | `{ code }` | organisateur, R4/R5/admin | lance la partie (≥ 2 joueurs, tous prêts) |
| `salle:suivant` | `{ code }` | organisateur, R4/R5/admin | termine le tour en cours, ou lance le suivant |
| `salle:arreter` | `{ code }` | organisateur, R4/R5/admin | arrête la partie (enregistrée sans gagnant) |
| `jeu:orga` | `{ code, donnees }` | organisateur, R4/R5/admin | réglage du mini-jeu pour le prochain tour, en salle d'attente ou entre deux tours (ex. options A / B de la minorité) |
| `jeu:action` | `{ code, donnees }` | joueur en jeu | joue son coup (une seule action par tour, sauf jeux de clics) |
| `accueil:suivre` | – | tous | reçoit `salles:maj` quand la liste change |
| `chat:rejoindre` | `{ canal }` | tous | `general`, `salle:<code>` ou `jeu:<code>:loups` / `jeu:<code>:morts` (droits donnés par le jeu) ; renvoie les 100 derniers messages |
| `chat:quitter` | `{ canal }` | tous | ne plus recevoir ce salon |
| `chat:envoyer` | `{ canal, texte, reponseA? }` | tous (sauf muets) | 200 caractères max, anti-flood 1/s et 6/15 s ; `reponseA` = id du message auquel on répond |
| `chat:reagir` | `{ canal, id, emoji }` | tous (sauf muets) | réaction ❤ (`62`) ou 🎉 (`74`) ; un 2e clic la retire ; 15 / 10 s max |
| `chat:supprimer` | `{ canal, id }` | auteur, R4/R5/admin | supprime un message |
| `chat:muet` | `{ joueurId, minutes }` | admin | rend muet (0 = lever) |
| `presence:suivre` | – | tous | renvoie `{ joueurs }` connectés puis reçoit `presence:maj` (bloc « En ligne » de l'accueil) |
| `presence:quitter` | – | tous | ne plus recevoir `presence:maj` |

| Serveur → client | Données |
|---|---|
| `salle:etat` | état complet de la salle (à chaque changement de phase) |
| `jeu:prive` | `{ code, vue }` — jeux libres : vue secrète du joueur (son rôle…), envoyée à lui seul |
| `salle:inscription` / `salle:desinscription` | `{ id, pseudo, nb }` en salle d'attente |
| `salle:pret` | `{ id, pret, nbPrets, nb }` |
| `salle:alerte` | `{ par }` — son + vibration chez les joueurs |
| `jeu:aAgi` | `{ tour, essai, joueurId, pseudo, fini, public }` — ex. résultat du dé en direct |
| `jeu:evenement` | `{ tour, essai, type, donnees }` — ex. feu vert, flash de couleur |
| `salles:maj` | la liste des salles a changé |
| `chat:message` | `{ id, canal, auteur: { id, pseudo, rang, role }, texte, date, reponse?: { id, auteur: { id, pseudo }, texte, supprime? }, reactions }` |
| `chat:reaction` | `{ canal, id, reactions: { '62': [{ id, pseudo }], '74': [...] } }` — toutes les réactions du message après le changement |
| `chat:supprime` | `{ canal, id }` |
| `chat:muet` | `{ muetMs }` — envoyé au joueur sanctionné |
| `presence:maj` | `{ joueurs: [{ id, pseudo, rang, role }] }` — joueurs connectés, triés par rang (au plus toutes les 1,5 s) |

### Chat

Deux types de salons : **général** (page d'accueil) et **un par salle** (joueurs, éliminés et spectateurs).
Les 100 derniers messages par salon sont gardés dans Redis (24 h pour le général, 12 h pour une salle) ;
ils ne sont pas archivés en base. Le texte est stocké brut et échappé à l'affichage. Code : `src/services/chatService.js`
et `public/js/chat.js` (widget réutilisable `LW.chat.monter(conteneur, canal)`).

- **Emojis Last War** : écrits `:lwNN:` dans le texte (images `public/emojis/lw01.png` → `lw79.png`, 7 par ligne
  dans le sélecteur, dans l'ordre des planches du jeu).
- **Réponses** : le message porte une citation figée (`reponse`, 100 caractères max) du message d'origine ;
  si l'original est supprimé, la citation est vidée (`supprime: true`).
- **Réactions** : hash Redis `chat:reac:<canal>`, champ `<idMessage>:<emoji>:<idJoueur>` = pseudo (une écriture
  atomique par réaction, pas de conflit entre joueurs). Les réactions des messages disparus sont nettoyées
  au chargement de l'historique.

### Joueurs en ligne

Bloc « 🟢 En ligne » en bas de l'accueil (`LW.afficherConnectes`, `public/js/commun.js`), hors chat. La liste est
calculée à la demande avec `io.fetchSockets()` (toutes instances via l'adaptateur Redis, rien à stocker) et envoyée
à jour (`presence:maj`, au plus toutes les 1,5 s) ; un joueur avec plusieurs onglets compte une fois.
« En ligne » = une page avec connexion temps réel ouverte (accueil ou salle).

## Le moteur de partie (`src/moteur/moteur.js`)

Phases d'une salle : `attente → tour → resultats → tour → … → termine`.

1. **Création** (HTTP) : paramètres validés, ligne `parties`, état Redis `salle:<code>`.
2. **Lancement** : `initialiser()` du mini-jeu, participations créées, tour 1.
3. **Tour** : `debutTour()` donne la consigne publique et d'éventuels événements programmés.
   Les actions sont stockées dans un hash Redis par tour (sans verrouiller toute la salle : 100 joueurs
   peuvent jouer en même temps). Le tour se termine quand tout le monde a fini (2 s plus tard, pour laisser voir le dernier coup) **ou** au chrono (+0,6 s de tolérance réseau).
4. **Résolution** (sous verrou, une seule instance) : `resoudreTour()` du mini-jeu, puis règles communes :
   * absent (n'a pas joué) = éliminé ;
   * plus aucun survivant parmi ceux qui ont joué → **le tour est rejoué entre eux** (l'état du jeu est restauré) ;
     les absents sont quand même éliminés ; si un seul joueur a joué, il passe ; si personne n'a joué, tout le monde rejoue ;
   * 5 rejeux d'affilée, `toursMax` atteint, ou mini-jeu épuisé (`estTermine`) avec plusieurs survivants → **mort subite** ;
   * un seul survivant → **manche décisive** : l'écran des résultats de ce tour s'affiche d'abord (toujours
     automatiquement), puis le **gagnant** est annoncé et enregistré en base (gagnant, positions, tours atteints).
5. **Résultats** : écran commun + détails du mini-jeu, puis tour suivant automatique (ou manuel).
   Un mini-jeu peut demander un temps d'animation (`details.revelationMs`, ex. cartes retournées une à une) :
   il s'ajoute à la pause, et le message et les listes qualifiés / éliminés n'apparaissent qu'après.

**Multi-instances** : chaque transition prend un verrou Redis (`SET NX PX`) ; chaque instance vérifie
les échéances toutes les secondes, donc si l'instance qui gérait un tour disparaît, une autre prend le relais.
Les messages passent par l'adaptateur Redis de Socket.IO. Un joueur qui se reconnecte (autre instance,
réseau coupé, fin de durée max d'une fonction Vercel) renvoie `salle:observer` et retrouve son état exact.

## Jeux libres : le Loup-Garou

Un module `libre: true` (ex. `src/minijeux/loup-garou/`) ne suit pas les tours d'élimination : après la salle d'attente,
la salle passe en phase `jeu` et le moteur délègue tout au module (`action`, `avancer` à l'échéance, `passer`, `exclure`,
`fin`). Interface détaillée en tête de `src/minijeux/index.js`.

* **Secrets** : l'état complet (rôles) reste sur le serveur. Tout le monde reçoit `vuePublique` (aucun rôle d'un vivant) ;
  chaque joueur reçoit en plus `vuePrivee` sur son salon personnel `joueur:<id>` (`jeu:prive`, aussi renvoyée par
  `salle:observer` à la reconnexion). Chaque action est revérifiée (phase, rôle, vivant, cible).
* **Chats** : le chat de la salle est le « Village » (fermé la nuit, lecture seule pour les morts et spectateurs) ;
  `jeu:<code>:loups` (loups vivants) et `jeu:<code>:morts` (Cimetière : morts et spectateurs). Un joueur qui perd l'accès
  (loup mort) est retiré du salon côté serveur. Le widget `LW.chat` affiche les salons en onglets (`definirSalons`, `bloquer`).
* **Déroulé** : distribution → nuit (Cupidon 1re nuit, Salvateur, Voyante, Loups, Sorcière ; un rôle mort « dort » quand
  même quelques secondes pour ne rien trahir) → annonce → débat (le meneur peut passer au vote) → vote (second vote entre
  ex aequo) → annonce → nuit… Chasseur et amoureux en chaîne ; victoire vérifiée après chaque série de morts.
* **Absents** : un joueur déconnecté garde son rôle ; l'organisateur ou un R4/R5/admin peut l'exclure (`salle:exclure`
  pendant la partie, seulement s'il n'a pas la salle ouverte) : il est mort, rôle révélé.
* **Fin** : `parties.resultat` = camp + gagnants, participations position 1 (gagnants) / 2. Pas de `gagnantId` :
  le classement des victoires ne compte que les mini-jeux.

## Versions et déploiement

Versions `vX.Y.Z` = tags Git créés par la pipeline (`.github/workflows/livraison.yml`) à partir des titres de PR
(Conventional Commits). Render suit la branche `production`, que seule la pipeline met à jour après les tests ;
revenir à une version = repointer `production` sur un ancien tag. `GET /api/sante` renvoie la version en ligne
et le nombre de parties en cours (la pipeline ne déploie pas pendant une partie). Détails : `docs/CICD.md`.

## Ajouter un mini-jeu

Créer `src/minijeux/mon-jeu/serveur.js` et `client.js` — rien d'autre à modifier. Interface détaillée en tête de
`src/minijeux/index.js` ; le plus simple est de copier `pile-ou-face/`.

Page **Jeux** : un jeu va dans « Jeux rapides » par défaut ; `categorie: 'soiree'` le range dans « Jeux de soirée ».
Les catégories et les cartes « Bientôt disponible » (ex. Loup-Garou) sont dans `src/minijeux/categories.js` ;
une carte « bientôt » disparaît d'elle-même dès que le dossier du jeu existe. Un jeu à rôles ou en équipe : module `libre: true` (voir ci-dessus).
