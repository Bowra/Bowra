# Connecter un serveur MCP d’équipe

Les propriétaires et administrateurs peuvent ajouter un serveur MCP comme connexion d’équipe dans **Centre des capacités → Connexions → Connexions d’équipe** pour que les Agents utilisent certaines capacités d’un service externe. Vous ajoutez le service et ses outils sélectionnés ; cela ne donne pas automatiquement aux membres un accès à un compte de ce service.

**Connexions d’équipe** est une seule liste : d’abord les serveurs MCP et documents OpenAPI, chaque ligne indiquant son type, puis les services intégrés. Recherchez par nom ou outil, ou utilisez **Type** pour n’afficher qu’un type.

Si chaque membre doit utiliser son propre compte sur le service plutôt qu’un compte partagé, les membres peuvent s’authentifier dans **Connexions → Mes connexions** ; voir [Connecter un service MCP personnel](personal-mcp.fr-FR.md).

## Ajouter le service et sélectionner les outils

1. Ouvrez **Centre des capacités → Connexions → Connexions d’équipe**, choisissez **Ajouter une connexion** en haut à droite, puis **Serveur MCP** sous **Connecter vous-même**.
2. L’assistant s’ouvre avec **Serveur MCP** déjà sélectionné. Saisissez son adresse. Si nécessaire, fournissez les identifiants ou terminez l’autorisation demandée.
3. Choisissez **Lire les outils**, attendez le chargement des outils, puis sélectionnez ceux nécessaires aux Agents.
4. Saisissez un nom de source et confirmez. La liste permet ensuite de la consulter, de tester sa connexion, de la désactiver ou de la modifier. Si vous fermez l’assistant après avoir saisi une adresse ou lu les outils, il demande d’abord **Abandonner ces modifications ?**

Les identifiants enregistrés ne peuvent pas être relus ou affichés. Utilisez uniquement des services de confiance et les droits minimaux. Le cloud exige des adresses HTTPS publiques ; les déploiements internes acceptent les adresses internes.
Si le service utilise OAuth, connectez un compte dont les contenus accessibles peuvent être partagés avec l’équipe. Les agents des membres autorisés utilisent les droits de ce compte. Après l’autorisation, choisissez les outils de la source, enregistrez la sélection, puis activez la source. Pour parcourir une longue liste, filtrez par catégorie et sélectionnez ou désélectionnez les résultats affichés. Si le service refuse l’adresse de retour, ouvrez Bowra via une adresse publique HTTPS vérifiée, puis relancez l’autorisation.

## Gérer les outils ajoutés

Les assistants intégrés, sauf Lead, l’assistant de configuration et Coach, peuvent appeler les outils d’une source activée dans les conversations. Un assistant peut d’abord afficher une étape **Charger les outils d’équipe** : il charge les outils dont la tâche a besoin avant de les appeler.

Vérifiez la connexion, modifiez nom et identifiants ou désactivez la source. Une désactivation bloque les nouveaux appels ; un appel externe en cours peut se terminer. Supprimer la source efface aussi ses identifiants et ne peut pas être annulé. Si vous ouvrez une connexion depuis **Gérer la connexion** sur la page Outils ou depuis le détail d’un outil, la page défile jusqu’à cette connexion et la met en évidence, et **Retour aux outils** dans l’en-tête ramène à la liste d’origine. Si la connexion du lien a été supprimée, la page l’indique ; retrouvez la connexion voulue dans la liste.

Si des Agents, tâches en cours ou planifications l’utilisent, vérifiez les conséquences et résolvez les dépendances avant désactivation ou suppression. Les services externes peuvent exécuter des actions irréversibles : vérifiez les règles d’utilisation des données de l’équipe et les autorisations du service avant activation.

## Actualiser la liste des outils

Lorsqu’un service MCP ajoute ou retire des outils, choisissez **Actualiser la liste des outils** dans les actions de la source (dans le menu **⋯** à droite de la carte). Bowra récupère d’abord les outils actuellement proposés par le service et affiche les différences avec la liste enregistrée :

- **Outils ajoutés** : outils désormais proposés par le service. Si vous n’avez sélectionné qu’une partie des outils lors de l’ajout de la source, les nouveaux outils ne sont pas importés automatiquement.
- **Outils supprimés du serveur** : outils que le service ne propose plus et qui n’avaient pas été importés. Leur suppression n’a aucun effet sur les Agents.
- **Outils importés qui ne fonctionneront plus** : outils importés que le service ne propose plus. Après la mise à jour, les Agents ne pourront plus les appeler. L’aperçu indique également les Agents, tâches en cours et tâches planifiées concernés ; ces dernières sont mises en pause jusqu’à une nouvelle confirmation de leurs dépendances. Si tous les outils importés ont été supprimés, la mise à jour désactive la source.
- **Outils modifiés** : outils toujours proposés dont la description ou les paramètres ont changé. Pour chacun, l’aperçu indique ce qui a changé et s’il est importé. Après la mise à jour, les Agents utilisent la nouvelle version dès leur prochain appel à un outil importé.

Aucune modification n’est appliquée avant que vous sélectionniez **Mettre à jour la liste des outils** ; **Annuler** conserve l’état actuel. Si la liste des outils ou leur utilisation change pendant votre vérification, Bowra la récupère à nouveau et vous demande d’examiner les nouvelles modifications. Si aucun outil n’a été ajouté, supprimé ni modifié, l’aperçu indique que la liste des outils est à jour.

Un service MCP qui nécessite une autorisation doit être autorisé avant l’actualisation de sa liste d’outils.

## Quand une autorisation prend fin

Un service autorisé continue de fonctionner sans intervention : Bowra renouvelle l’accès quand c’est nécessaire, une seule fois pour toute l’équipe, même si plusieurs conversations utilisent le service en même temps. Si le service n’accepte plus l’autorisation (par exemple parce qu’elle a expiré après une longue période sans utilisation, que quelqu’un a retiré l’accès de Bowra dans le service ou que le service a changé de serveur de connexion), la carte de la source affiche **Autorisation nécessaire** avec un bouton **Autoriser**. Les appels des conversations ne sont alors pas envoyés, et l’Agent invite l’utilisateur à contacter un administrateur de l’équipe.

Sélectionnez **Autoriser** et reconnectez-vous au service ; les outils importés sont conservés. Tant que l’autorisation est en attente, vous pouvez toujours désactiver la source. **Actualiser la liste des outils** est de nouveau disponible une fois la source autorisée.

## Choisir les outils à importer

Pour importer des outils que vous n’aviez pas sélectionnés lors de l’ajout de la source, ou des outils qu’une actualisation vient d’ajouter, choisissez **Choisir les outils** dans les actions de la source (dans le menu **⋯** à droite de la carte). Lorsqu’une source n’importe qu’une partie des outils et qu’une actualisation en ajoute de nouveaux, le message de confirmation propose aussi **Choisir les outils**, avec les nouveaux outils marqués **Nouveau**.

La liste affiche tous les outils de la dernière liste enregistrée ; les outils importés sont cochés. Cochez ceux que les Agents doivent utiliser, puis sélectionnez **Enregistrer**. Gardez au moins un outil sélectionné ; pour n’en utiliser aucun, désactivez plutôt la source.

Si vous décochez des outils actuellement importés, Bowra affiche d’abord l’impact : les outils qui seront supprimés de la sélection ainsi que les Agents, tâches en cours et tâches planifiées qui utilisent cette source. Aucune modification n’est appliquée avant que vous sélectionniez **Confirmer et enregistrer** ; **Retour** ramène à la liste. Après l’enregistrement, les Agents ne peuvent plus appeler ces outils et les tâches planifiées concernées sont mises en pause jusqu’à une nouvelle confirmation de leurs dépendances.

## Confirmer chaque appel pouvant modifier des données

Lorsque votre déploiement active la confirmation des appels, Bowra demande au membre qui a lancé une tâche de confirmer avant d’appeler un outil MCP susceptible de modifier des données. La confirmation apparaît dans la conversation sous l’étape en attente et affiche la connexion d’équipe, l’outil, sa description, si l’outil modifie des systèmes externes, peut supprimer ou remplacer des données, ou si son risque n’est pas vérifié, et tous les arguments qui seront envoyés :

- **Autoriser cet appel** exécute cet appel une fois avec les arguments affichés.
- **Toujours autoriser dans cette conversation** autorise aussi les appels suivants au même outil dans la conversation actuelle. L’autorisation prend fin avec la conversation ou lorsque la définition de l’outil change.
- **Refuser et passer** n’exécute pas l’appel.
- Sans décision dans les trois minutes, l’appel est ignoré.

Après votre décision, la demande reste dans la conversation sous forme d’une ligne indiquant votre décision. Si vous êtes sur une autre page, un avis mène à la conversation et le titre de l’onglet indique le nombre d’actions en attente.

Les outils que le service indique comme en lecture seule s’exécutent sans demande. Un outil indiqué à la fois comme en lecture seule et comme supprimant des données est traité comme non indiqué. Les outils indiqués comme écrivant ou supprimant des données peuvent alors être sélectionnés pour les Agents et sont confirmés à chaque appel. Les outils sans indication ne peuvent être sélectionnés pour les Agents qu’après la confirmation de leur catégorie par un propriétaire ou un administrateur ; lorsque l’assistant les utilise, chaque appel est confirmé. Chaque appel utilise le compte avec lequel la source a été connectée et agit donc avec ce compte pour tous les membres. Les tâches planifiées n’ont personne pour confirmer : leurs appels à ces outils sont ignorés.

### Confirmer la catégorie d’un outil

Les propriétaires et administrateurs peuvent indiquer ce que fait chaque outil d’une source MCP lorsque le service l’indique mal ou pas du tout :

1. Choisissez **Confirmer les catégories d’outils** dans les actions de la source (menu **⋯** à droite de la carte).
2. Chaque outil indique ce que le service a marqué et ce que cela signifie. Choisissez **Lecture seule**, **Modifie des systèmes externes** ou **Supprime ou remplace** ; **Comme indiqué par le service** conserve l’indication du service, et un outil que le service n’a pas marqué affiche **Non confirmée** jusqu’à votre choix. Les catégories inférieures à l’indication du service ne sont pas proposées.
3. Sélectionnez **Enregistrer**. La modification s’applique à partir de la tâche suivante.

Un outil confirmé en lecture seule s’exécute sans demande, et un outil sans indication dont la catégorie est confirmée peut être sélectionné pour les Agents. Si le service modifie ensuite la définition d’un outil, sa confirmation ne s’applique plus et la liste demande de la confirmer à nouveau. Ne confirmez **Lecture seule** que pour les outils qui ne peuvent pas modifier de données.

## Exécuter des workflows n8n

Lorsque votre déploiement active les outils de workflow n8n, une source MCP connectée au serveur MCP d’instance de n8n (une adresse qui se termine par `/mcp-server/http`) peut proposer des workflows n8n comme outils. Chaque workflow approuvé exécute sa version publiée dans n8n et attend le résultat ; il s’exécute donc toujours de la même façon.

1. Dans n8n, publiez le workflow et activez **Available in MCP**. Les workflows démarrés par un webhook ou une planification peuvent être approuvés.
2. Dans Bowra, choisissez **Workflows n8n** dans les actions de la source (menu **⋯** à droite de la carte). Les workflows non publiés ou non disponibles dans MCP sont comptés, mais pas listés.
3. Sélectionnez **Examiner** à côté d’un workflow. Choisissez sa catégorie selon ce qu’il fait aux données, rédigez la description que lit le modèle et vérifiez le schéma d’entrée : les champs du corps de la requête webhook. Le brouillon liste les champs que lit la version publiée ; ajoutez les types et marquez les champs obligatoires.
4. Sélectionnez **Approuver**. Le workflow devient un outil à partir de la tâche suivante.

L’assistant peut utiliser les workflows approuvés dans n’importe quelle tâche. Pour donner à un Agent personnalisé les workflows d’une source, créez un Plugin à partir du modèle **Workflows n8n** dans **Centre des capacités → Plugins → Plugins d’équipe**, puis sélectionnez ce Plugin dans l’Agent.

À savoir :

- Une exécution attend jusqu’à 5 minutes, ou 15 minutes dans une tâche planifiée. Une exécution plus longue est signalée comme toujours en cours, avec un lien vers l’exécution dans n8n.
- Si le workflow est republié dans n8n, les exécutions s’arrêtent avec « version modifiée » jusqu’à ce que vous examiniez et approuviez la nouvelle version.
- Les workflows en lecture seule s’exécutent sans demande, y compris dans les tâches planifiées. Les workflows qui écrivent ou suppriment des données demandent confirmation au membre qui a lancé la tâche à chaque exécution, et nécessitent que la confirmation des appels soit activée.
- Les workflows s’exécutent avec le compte n8n qui a autorisé la source. Quand n8n le demande, n’accordez que la lecture des workflows, leur exécution et la lecture des exécutions.
- Il n’est pas nécessaire d’importer les propres outils de n8n pour exécuter les workflows approuvés. Importer `execute_workflow` permet à l’assistant d’exécuter sans votre approbation n’importe quel workflow disponible dans MCP ; laissez-le donc désélectionné.
- n8n limite les requêtes MCP d’une même adresse (100 par 5 minutes par défaut). Bowra reste sous cette limite ; un administrateur n8n peut l’augmenter avec `N8N_MCP_SERVER_RATE_LIMIT`.
