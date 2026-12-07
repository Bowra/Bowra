# Gérer les membres de l’équipe

Les propriétaires et administrateurs peuvent consulter les membres, inviter ou ajouter des collègues et gérer leurs espaces dans **Paramètres de l’équipe → Équipe et personnes → Personnes**. La liste des membres s’affiche par défaut. Recherchez par pseudonyme ou e-mail, filtrez par rôle et parcourez les pages. La liste indique pour chaque personne son rôle dans l’équipe, ses espaces, son niveau et sa dernière activité ; la colonne **Espaces** compte les espaces de la personne et ceux qu’elle administre. Membres et invitations en attente partagent **Par page**, dans la pagination sous la liste : 10 par défaut sur téléphone, 25 sur ordinateur ; les choix sont 10, 25 ou 50. La pagination n’apparaît pas tant que la liste compte 10 éléments ou moins. Elle se trouve au-dessus et au-dessous de la liste et indique les lignes affichées. Recherche, filtres, page et taille de page sont conservés dans le lien. Lorsque des invitations peuvent être envoyées ou sont encore en attente, la page comporte deux onglets, **Membres** et **Invitations en attente**, et le compteur de l’onglet indique le nombre de résultats filtrés ; sinon, la liste des membres suit directement l’en-tête. **Invitations en attente** permet de chercher par e-mail et de traiter les invitations page par page ; adaptez ou effacez la recherche si elle ne renvoie rien. Sur ordinateur, développez les groupes de paramètres ; sur écran étroit, utilisez le sélecteur **Paramètres**.

## Inviter ou ajouter des collègues

- Édition cloud : **Inviter des personnes** demande une adresse e-mail. Si un choix de mode d’arrivée est proposé, ajoutez la personne à des espaces précis dès l’acceptation ou seulement à l’équipe, puis attribuez les espaces plus tard. Sans ce choix, elle rejoint seulement l’équipe. Pour des espaces précis, recherchez et sélectionnez jusqu’à 20 espaces ; la liste indique le nombre de résultats et les sélections peuvent être retirées en haut. Tous reçoivent le même rôle initial. Avant l’envoi, vérifiez l’e-mail, le mode d’arrivée, le nombre d’espaces et le rôle en bas. Si l’e-mail manque ou est mal formé, ou si aucun espace n’est choisi, l’envoi indique ce qui manque à l’endroit concerné et y place le curseur. Une sélection manquante est signalée. Après l’envoi, lisez le résultat : si l’e-mail n’a pas été envoyé, copiez le lien d’invitation et transmettez-le par un canal adapté.
- Plusieurs personnes à la fois : utilisez **Ajout groupé**, décrit plus bas.
- Déploiement privé : **Ajouter un membre** demande un nom et un e-mail. Si un accès initial aux espaces est proposé, choisissez les espaces (jusqu’à 20) et le rôle, ou l’équipe seulement. Le membre rejoint immédiatement l’équipe, puis chaque espace choisi. Sur la page de confirmation, copiez le lien à usage unique de définition du mot de passe et transmettez-le par un canal sécurisé ; il expire après 15 minutes. La page indique aussi, pour chaque espace choisi, s’il a été ajouté ou pourquoi il ne l’a pas été ; le compte est conservé dans tous les cas. **Terminé** ouvre le détail de la personne, où vous pouvez ajouter un espace en échec ; **Ajouter une autre personne** passe à la suivante.

Si l’e-mail appartient déjà à un membre, la page le signale et ne crée aucun doublon.

## Ajouter plusieurs personnes

En haut de la page des membres, sélectionnez **Ajout groupé**. L’édition cloud propose deux modes : **Coller des e-mails** envoie une invitation d’équipe à chaque adresse, **Importer un tableau** (sélectionné d’abord) ajoute des personnes depuis un fichier. Un déploiement privé ne propose que le tableau.

### Coller des e-mails (édition cloud)

Saisissez une adresse par ligne ou séparez-les par virgules ou points-virgules. **Importer un CSV d’e-mails à une colonne** remplit la liste à vérifier. Chaque lot accepte jusqu’à 25 adresses distinctes ; le bas indique les adresses valides et les doublons. Corrigez les erreurs de format avant l’envoi. Si le mode d’arrivée est proposé, tous reçoivent les mêmes accès initiaux aux espaces. Après **Envoyer les invitations groupées**, chaque personne a son résultat ; copiez son lien d’invitation si l’e-mail n’a pas été envoyé. Si vous fermez la fenêtre avant d’avoir copié tous ces liens, une confirmation vous est demandée.

### Importer un tableau

La fenêtre procède en trois étapes.

1. **Choisir le fichier.** Sélectionnez **Télécharger le modèle Excel (recommandé)** ou **Télécharger le modèle CSV**. Les deux modèles utilisent des en-têtes dans la langue actuelle de l’interface. Conservez les en-têtes et importez le fichier Excel (.xlsx) ou CSV UTF-8 rempli. Chaque fichier peut contenir jusqu’à 100 lignes de données et peser jusqu’à 2 Mio. Choisissez ensuite **Rôle dans les espaces du tableau** : Membre par défaut, ou Administrateur ou Lecteur. Chaque espace du fichier est rejoint avec ce rôle ; les personnes déjà présentes dans un espace gardent le leur. Sélectionnez **Aperçu**.
2. **Aperçu.** Rien n’a encore changé. Les totaux indiquent les nouveaux comptes, les invitations (édition cloud) ou les arrivées dans l’équipe (déploiement privé), les personnes déjà membres et les lignes avec problèmes ; la ligne suivante indique les places utilisées et les accès aux espaces accordés ou ignorés. **Avec problèmes** n’affiche que les lignes à corriger, chacune avec sa raison. Si l’équipe manque de places ou si aucune ligne ne peut être importée, le bouton d’importation reste indisponible et la fenêtre explique pourquoi : libérez des places ou augmentez la limite, puis relancez l’aperçu, ou retirez ces personnes du fichier. **Revenir** permet de changer le fichier ou le rôle ; le bouton d’importation indique le nombre de lignes.
3. **Résultat.** Les lignes avec problèmes apparaissent en premier. **Importer un autre lot** recommence, **Terminé** ferme la fenêtre.

L’adresse e-mail est obligatoire. Le nom affiché et l’espace sont facultatifs. Séparez les noms complets des espaces par des points-virgules (`;` ou `；`) dans la même cellule, par exemple `Marketing ; Service client`. Si le contenu entier de la cellule correspond au nom d’un espace de l’équipe, cet espace est prioritaire. Vous pouvez aussi répéter la même adresse sur plusieurs lignes, à raison d’un espace par ligne. Laissez la cellule Espace vide pour ajouter la personne à l’équipe uniquement. Une invitation en attente peut inclure jusqu’à 20 espaces, en comptant ceux déjà attribués et ceux du fichier.

Chaque nouveau compte rejoint l’équipe comme membre et occupe immédiatement une place. La personne peut utiliser la connexion unique ou choisir **Mot de passe oublié** pour définir son mot de passe par e-mail. Si les espaces à attribuer changent après l’aperçu, importez à nouveau le fichier et vérifiez les espaces mis à jour.

Les membres existants conservent leur nom affiché et leurs rôles. Les personnes disposant déjà d’un compte cloud doivent accepter l’invitation pour rejoindre l’équipe ; vous pouvez copier le lien d’invitation depuis leur ligne. Les nouveaux membres d’un espace reçoivent le rôle choisi. Les espaces inconnus ou archivés sont ignorés. Consultez les résultats et importez de nouveau les lignes corrigées.

### Gérer les membres dans le chat à partir d’un tableau

Joignez un tableau et demandez à l’agent de configuration de synchroniser les accès aux espaces. L’aperçu distingue les ajouts à l’équipe des accès aux espaces. S’il manque des places, vous pouvez appliquer les changements possibles ou libérer des places et demander un nouvel aperçu. Les propriétaires et administrateurs d’équipe peuvent confirmer ensemble, sur une carte distincte, la création de plusieurs espaces dont ils ont fourni les noms exacts. Demandez ensuite un nouvel aperçu de l’importation.

### Consulter les membres ou ajouter toute l’équipe à un espace dans le chat

Demandez la liste des membres à l’agent de configuration. Vous pouvez la filtrer par nom, adresse e-mail ou rôle. Les propriétaires et administrateurs d’équipe peuvent consulter les membres actifs de l’équipe et les membres de chacun de ses espaces. Les administrateurs d’espace peuvent consulter les membres de l’espace actuel.

Si vous êtes propriétaire ou administrateur de l’équipe, vous pouvez dire « Ajoute tous les membres de l’équipe à Bowhead Dev ». Les personnes déjà présentes conservent leur rôle et les nouvelles reçoivent par défaut le rôle Membre. Si tout le monde est déjà dans l’espace, aucune confirmation n’est nécessaire.

Vérifiez l’espace, le rôle et les nombres sur la carte, puis confirmez une seule fois. La carte affiche l’avancement et le résultat de chaque personne, même pour plusieurs lots. Si l’état tarde à s’afficher, actualisez-le sur la même carte. Après avoir corrigé un problème, vous pouvez soumettre uniquement les personnes concernées.

## Ouvrir le détail d’une personne

Sélectionnez la ligne d’une personne, ou le nombre d’espaces qu’elle affiche, pour ouvrir son détail à côté de la liste ; **Gérer les espaces** dans **Plus** ouvre le même panneau. Il comporte deux onglets, **Espaces** et **Profil et compte**. Le lien de la page conserve la personne et l’onglet ouverts ; **Fermer** ou le bouton Retour du navigateur revient à la liste.

Dans **Espaces** :

- Pour ajouter la personne à un espace, choisissez-le sous **Ajouter à un espace** (ceux où elle se trouve déjà n’y figurent pas), choisissez un rôle (Membre par défaut), puis **Ajouter**.
- Modifiez un rôle directement dans sa ligne. Un rôle plus élevé s’applique aussitôt ; un rôle inférieur demande d’abord confirmation. Le seul administrateur d’un espace garde son rôle et la ligne explique pourquoi : nommez d’abord un autre administrateur de cet espace.
- Pour retirer la personne d’un espace, choisissez **Retirer de l’espace** dans le menu **Plus** de cet espace. Ajouts et retraits s’appliquent aussitôt et proposent **Annuler** pendant quelques secondes.
- Sélectionnez le nom d’un espace pour l’ouvrir dans **Espaces**. Au-delà de 8 espaces, une recherche apparaît au-dessus de la liste. Les espaces archivés sont regroupés sous **Espaces archivés** et ne peuvent être modifiés qu’après restauration.

Retirer l’accès concerne uniquement cet espace et ne retire pas le membre de l’équipe. En général, la personne ne peut plus consulter ni modifier les conversations, rapports et plans de l’espace, y compris les siens, et ils disparaissent de sa recherche globale. Ses fichiers dans sa base de connaissances personnelle restent accessibles. Elle peut encore arrêter ses propres conversations en cours. Les rapports partagés avec elle restent lisibles selon leurs paramètres de partage. Accorder de nouveau l’accès rétablit l’ensemble.

**Profil et compte** regroupe les actions sur le compte : **Rôle dans l’équipe** (seul le propriétaire peut le modifier), **Crédits**, **Connexion** (lien de réinitialisation du mot de passe et, dans Business, informations d’authentification unique et canaux de messagerie une fois configurés par l’équipe), **Profil organisationnel** s’il est disponible, puis **Transférer la propriété** (propriétaire uniquement) et **Retirer de l’équipe**. Une action indisponible reste visible avec sa raison.

## Retirer des membres

Dans **Plus**, ou sous **Profil et compte** dans le détail de la personne, choisissez **Retirer de l’équipe** et vérifiez la confirmation. Dans le cloud, la personne quitte l’équipe actuelle et perd les accès aux espaces de cette équipe. Dans un déploiement privé, son compte est aussi désactivé dans ce déploiement et ses sessions actuelles se terminent. Le propriétaire, vous-même et certains administrateurs uniques ne peuvent pas être retirés directement ; la page explique le transfert nécessaire.

Pour plusieurs personnes, sélectionnez les membres de la page actuelle ou **Sélectionner les membres retirables de cette page**, au-dessus des cartes sur téléphone. Choisissez **Retirer la sélection**, vérifiez la liste et les conséquences, puis saisissez le nombre de personnes pour confirmer. La sélection ne couvre que la page actuelle ; après un changement de recherche, rôle, page ou une actualisation, recommencez la sélection. Les réussites et échecs sont comptés séparément ; les échecs ne sont pas relancés automatiquement. Le propriétaire et vous-même ne sont pas sélectionnables, et les protections des administrateurs sont vérifiées pour chaque personne.

## Consulter les crédits d’un membre

Si vous avez l’autorisation correspondante, **Voir les crédits**, sous **Profil et compte → Crédits** dans le détail de la personne, ouvre les détails de solde et d’utilisation du membre. Les opérations sont paginées et filtrables par type ; réservations, remboursements, suppléments et libérations de réservations liées à la génération de brouillons sont distingués. Sans cette autorisation, l’entrée n’apparaît pas.
