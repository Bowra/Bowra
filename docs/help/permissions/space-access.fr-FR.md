# Accorder un accès à l’espace

Ce guide vous aide à permettre à un collègue de collaborer dans un espace. Vous devez pouvoir gérer cet espace ; être administrateur d’équipe ne vous en rend pas automatiquement administrateur.

## Avant de commencer

Vérifiez équipe, espace, compte du collègue et travail nécessaire. Choisissez le rôle le moins puissant suffisant. L’ajout à un espace n’accorde pas l’accès aux données métier externes ou aux ressources privées.

## Ajouter un membre

1. Ouvrez l’espace cible, puis **Paramètres de l’espace → Membres**.
   La page gère uniquement l’espace actuel ; pour en gérer un autre, changez d’abord d’espace en haut de l’écran.
2. Sous **Ajouter un membre existant de l’équipe**, recherchez le collègue par nom ou adresse e-mail et sélectionnez-le. Seuls les membres de l’équipe qui ne sont pas encore dans cet espace sont proposés. Pour une personne extérieure à l’équipe, un propriétaire ou administrateur d’équipe l’ajoute d’abord à l’équipe.
3. Choisissez un rôle, puis **Ajouter à l’espace**.
4. Demandez au collègue d’actualiser, de sélectionner l’espace et de vérifier les entrées attendues.

Les rôles sont proposés dans l’ordre **Administrateur**, **Membre** et **Lecteur** ; **Membre** est présélectionné. Choisissez **Membre** pour le travail courant, **Lecteur** pour la consultation et **Administrateur** uniquement pour gérer membres et paramètres.

## Modifier ou retirer l’accès

Dans la liste, choisissez un nouveau rôle en fin de ligne. Un rôle supérieur s’applique immédiatement. Un rôle inférieur, par exemple d’Administrateur à Membre ou Lecteur, ou de Membre à Lecteur, demande d’abord une confirmation : la boîte de dialogue indique la personne, l’ancien et le nouveau rôle, et ce qu’elle perd. Choisissez **Modifier le rôle** pour l’appliquer ou **Annuler** pour conserver le rôle actuel. Si vous abaissez votre propre rôle, vous ne pourrez plus modifier les rôles ni retirer des membres sur cette page. Pour retirer l’accès, choisissez **⋯ → Retirer…** sur la ligne et confirmez, puis rouvrez la liste pour vérifier. Le retrait termine les accès futurs via cet espace. Il ne supprime pas ses travaux et ne révoque pas automatiquement les autorisations indépendantes d’équipe, de ressources ou de données.

Seuls les administrateurs de cet espace peuvent modifier les rôles et retirer des membres. Si vous êtes propriétaire ou administrateur d’équipe sans être administrateur de cet espace, la page indique votre rôle dans l’espace : vous pouvez toujours ajouter des membres de l’équipe, mais les rôles et le retrait sont indisponibles. Adressez-vous à un administrateur de l’espace, ou utilisez **Ouvrir Personnes** pour ajuster l’accès de chaque personne dans les paramètres de l’équipe.

## Gérer les espaces depuis les paramètres de l’équipe

Propriétaires et administrateurs créent des espaces avec **Nouvel espace** dans l’en-tête de **Paramètres de l’équipe → Espaces** et consultent les nombres de membres et d’administrateurs, leur propre rôle et la date de création ; les espaces archivés portent la mention **Archivé**. Le contenu reste accessible aux membres disposant des accès correspondants.

- Recherchez par nom ou identifiant (la liste se filtre pendant la saisie), filtrez par tous, actifs ou archivés et utilisez la pagination du bas. **Par page** propose 20, 50 ou 100 espaces. Un changement de recherche, état ou taille revient à la première page.
- Un échec de chargement affiche une erreur et **Réessayer**. Un chargement échoué ne prouve pas l’absence de résultats ; **Réessayer** relance les mêmes conditions. Si l’archivage, la restauration ou le changement d’administrateurs échoue, la liste reste affichée et la raison apparaît au-dessus.
- Cliquez sur la ligne d’un espace pour ouvrir son détail et gérer ses membres (administrateurs compris) et ses consignes de travail de l’IA, comme décrit dans [Créer et gérer des espaces](../manage-spaces.fr-FR.md) ; le ⋯ de la ligne archive ou restaure l’espace. Sur la page **Accès aux espaces** d’un espace, propriétaires et administrateurs d’équipe ouvrent ce détail avec **Ouvrir dans les paramètres de l’équipe** dans l’en-tête. L’archivage s’exécute immédiatement et affiche **Annuler** en haut, qui restaure aussitôt l’espace. L’archivage suspend nouveaux travaux, changements de membres et tâches planifiées. Pour restaurer un espace sans administrateur actif, choisissez d’abord un membre actif de l’équipe. Les tâches suspendues par archivage sont réactivées et suivent leur calendrier à partir de la restauration ; les exécutions manquées ne sont pas rattrapées. Les tâches mises en pause manuellement le restent. Si leur propriétaire a déjà atteint sa limite de tâches actives, elles restent en pause avec une explication.

Sans entrée de gestion des membres, contactez un administrateur actuel. Si le collègue entre dans l’espace sans pouvoir utiliser un Agent ou interroger les données, consultez [Résoudre les problèmes d’accès](troubleshoot-access.fr-FR.md).
