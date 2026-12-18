# Planning familial : mise en ligne

Ce dossier contient l'appli installable (téléphone et ordinateur), avec synchronisation entre appareils et notifications. Compte environ 45 minutes la première fois. Les étapes 1 à 5 suffisent pour utiliser l'appli. Les étapes 6 à 8 ajoutent les notifications.

Ce que tu utilises déjà pour ton carnet de bord sert ici aussi : Supabase pour les données, GitHub Pages pour héberger la page.

## Avant de commencer : trois règles

1. **Le dépôt GitHub sera public** (c'est la condition de GitHub Pages gratuit). Il ne contient que le code de l'appli. Vos données restent dans Supabase, protégées par des règles d'accès.
2. **N'envoie jamais `donnees-actuelles.json` sur GitHub.** Ce fichier contient vos tâches et vos noms. Tu l'importeras directement depuis l'appli (étape 5).
3. **Ne colle jamais une clé secrète** (clé « secret », « service_role », clé privée de notification) dans un fichier de l'appli ni dans une conversation. La clé publique de `config.js` est faite pour être visible.

---

## 1. Créer les tables dans Supabase

1. Ouvre ton projet Supabase, puis **SQL Editor** → **New query**.
2. Ouvre le fichier `supabase/migrations/001_planning_familial.sql`, copie tout son contenu, colle-le dans l'éditeur.
3. Clique sur **Run**. Le message « Success. No rows returned » est le bon résultat.

Ce script crée uniquement des tables qui commencent par `fam_`. Il ne touche pas à ton carnet de bord ni à « ma-maison ».

## 2. Autoriser l'adresse de l'appli pour la connexion

1. Décide de l'adresse finale : `https://TON-PSEUDO-GITHUB.github.io/planning-famille/` (le nom du dépôt de l'étape 4 doit être `planning-famille`).
2. Supabase → **Authentication** → **URL Configuration** → dans **Redirect URLs**, ajoute :
   `https://TON-PSEUDO-GITHUB.github.io/planning-famille/**`
   Ne modifie pas la « Site URL » si elle sert à ton carnet de bord.
3. Optionnel, utile sur iPhone : **Authentication** → **Emails** (Email Templates) → **Magic Link**. Ajoute une ligne `Ton code : {{ .Token }}` dans le message. L'appli propose alors de saisir ce code, ce qui évite les problèmes de lien ouvert dans le mauvais navigateur.

## 3. Renseigner `config.js`

1. Supabase → **Project Settings** → **API Keys**. Note l'adresse du projet (**Project URL**, de la forme `https://xxxx.supabase.co`) et la **clé publique** (« Publishable key », ou « anon public »).
2. Ouvre `config.js` dans un éditeur de texte et remplace les deux valeurs `COLLE-ICI-…`. Laisse `VAPID_PUBLIC_KEY` vide pour l'instant.

## 4. Mettre l'appli en ligne avec GitHub Pages

1. Sur GitHub : **New repository**, nom `planning-famille`, **Public**.
2. **Add file** → **Upload files**. Glisse **le contenu du dossier** (pas le dossier lui-même) : `index.html`, `app.js`, `style.css`, `engine.js`, `db.js`, `auth.js`, `push.js`, `sw.js`, `config.js`, `manifest.webmanifest`, `vapid.html`, les dossiers `icons`, `vendor` et `supabase`. Valide avec **Commit changes**.
3. **Settings** → **Pages** → **Build and deployment** → Source : *Deploy from a branch*, branche `main`, dossier `/ (root)`. Après une ou deux minutes, GitHub affiche l'adresse du site.

## 5. Premier lancement et import de vos données

1. Ouvre l'adresse sur ton téléphone. Saisis ton e-mail, demande un lien (ou un code), connecte-toi.
2. Choisis **Créer le foyer**.
3. **Réglages** (en haut à droite) → **Importer une sauvegarde** → choisis `donnees-actuelles.json` (transmets-le-toi par e-mail ou par ton espace de fichiers, mais pas par GitHub) → **Importer**.
4. Toujours dans Réglages : choisis **Qui es-tu ?**, puis enregistre un **mot de passe** (8 caractères minimum). C'est plus pratique que le lien par e-mail, surtout sur iPhone.
5. Pour inviter ta femme : Réglages → **Inviter quelqu'un** → un code s'affiche (valable 48 heures, utilisable une fois). Elle ouvre l'appli, se connecte avec son e-mail, choisit **Quelqu'un t'a invité** et saisit le code. Elle choisit ensuite son prénom dans « Qui es-tu ? ».
6. Les enfants n'ont pas besoin de compte : ils sont déjà des membres du planning.

**Installer l'appli** :
- Android (Chrome) : menu ⋮ → *Installer l'application*.
- iPhone (Safari) : bouton Partager → *Sur l'écran d'accueil*. Ouvre ensuite l'appli depuis son icône.
- Ordinateur (Chrome ou Edge) : icône « Installer » dans la barre d'adresse.

Dès qu'une personne coche une tâche, les autres appareils la voient en quelques secondes.

---

## 6. Créer les clés de notification

1. Sur ton ordinateur, double-clique sur `vapid.html` (ouvre-le dans ton navigateur) et clique sur **Créer mes clés**.
2. Copie la **clé publique** dans `config.js`, à la ligne `VAPID_PUBLIC_KEY`, puis remplace `config.js` sur GitHub (ouvre le fichier sur GitHub → crayon → colle → Commit).
3. Garde la page ouverte : tu auras besoin de la **clé privée** à l'étape suivante. Elle ne doit aller nulle part ailleurs.

## 7. Déployer la fonction d'envoi

1. Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**. Nom : `fam-push`.
2. Remplace tout le contenu de l'éditeur par celui de `supabase/functions/fam-push/index.ts`, puis **Deploy**.
3. Dans les réglages de cette fonction, **désactive la vérification JWT** (« Verify JWT » / « Enforce JWT verification »). La fonction contrôle elle-même qui l'appelle.
4. **Edge Functions** → **Secrets** : ajoute quatre secrets.
   - `VAPID_PUBLIC_KEY` : la clé publique de l'étape 6
   - `VAPID_PRIVATE_KEY` : la clé privée de l'étape 6
   - `VAPID_SUBJECT` : `mailto:` suivi de ton adresse, par exemple `mailto:toi@exemple.fr`
   - `CRON_SECRET` : un texte long et aléatoire de ton choix (30 caractères ou plus). Retiens-le pour l'étape 8.
5. Si tu avais désactivé les anciennes clés « service_role » de Supabase, la fonction peut échouer à lire la base. Dans ce cas, crée une **clé secrète** (Project Settings → API Keys → *Create new secret key*) et enregistre-la dans les secrets sous le nom `FAM_SECRET_KEY`.

## 8. Programmer l'envoi toutes les 5 minutes

1. Ouvre `supabase/migrations/002_notifications_planifiees.sql`.
2. Remplace `<REF_DU_PROJET>` (la partie avant `.supabase.co`) et `<SECRET_CRON>` (le `CRON_SECRET` de l'étape 7).
3. Colle le résultat dans **SQL Editor** → **Run**.

## 9. Activer les notifications sur chaque téléphone

1. Ouvre l'appli installée → **Réglages** → **Activer sur cet appareil** → autorise les notifications.
2. Clique sur **Envoyer un test** : une notification doit arriver dans quelques secondes.
3. Règle l'heure du résumé du matin et choisis les rappels souhaités. Chaque personne règle les siens.

**iPhone** : les notifications ne fonctionnent que si l'appli est ajoutée à l'écran d'accueil (iOS 16.4 ou plus récent) et ouverte depuis son icône.

---

## Comment ça marche, en bref

- Les données du foyer sont partagées par toutes les personnes du foyer. Les tâches et listes **privées** et les réglages de chacun ne sont lisibles que par leur auteur, même par les autres membres du foyer.
- Si deux personnes modifient exactement le même élément au même moment, la dernière modification gagne.
- Hors connexion, l'appli s'ouvre avec la dernière copie reçue. Les modifications demandent une connexion.
- Une notification n'est envoyée qu'une fois. Le serveur ne la renvoie pas si tu ouvres l'appli sur un autre appareil.
- Un projet Supabase gratuit se met en pause après une semaine sans activité. L'envoi toutes les 5 minutes compte comme de l'activité.

## Si quelque chose ne marche pas

| Symptôme | Piste |
| --- | --- |
| « Configuration manquante » | `config.js` n'a pas été modifié sur GitHub, ou la page est en cache : recharge-la. |
| « Impossible d'ouvrir le planning… script SQL » | L'étape 1 n'a pas été exécutée jusqu'au bout. Relance le script, il peut être rejoué sans risque. |
| Le lien de connexion ne mène à rien | L'adresse n'est pas dans les Redirect URLs (étape 2). Sinon, utilise le mot de passe ou le code. |
| « Rate limit » à la connexion | Supabase limite les e-mails envoyés. Attends un peu, ou connecte-toi avec ton mot de passe. |
| Les notifications n'arrivent pas | Clique sur « Envoyer un test ». Sans réponse : vérifie la clé publique dans `config.js`, les quatre secrets de l'étape 7, et dans Edge Functions → fam-push → Logs. |
| Ça marche sur Android mais pas sur iPhone | L'appli doit être installée sur l'écran d'accueil et ouverte depuis l'icône. |

## Pour modifier l'appli plus tard

Les sources lisibles sont dans l'archive séparée `planning-familial-sources.zip` : `build.py` reconstruit les fichiers de l'appli, et `tests/` contient les tests automatiques. Elles ne vont pas sur GitHub. Pour une évolution, redonne simplement cette archive à Claude.
