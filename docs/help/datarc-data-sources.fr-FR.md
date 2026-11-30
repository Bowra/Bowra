# Connecter et utiliser une source Datarc

## Configurer la connexion

Les propriétaires et administrateurs ouvrent **Paramètres de l’équipe → Sources de données**. Ajoutez une source Datarc en indiquant le nom, l’adresse, la clé d’accès et, si nécessaire, l’UID du compte. Choisissez **Tester la connexion** avant d’enregistrer ; le résultat s’affiche en haut de la boîte de dialogue. Si vous modifiez ensuite l’adresse, la clé ou le compte, testez à nouveau. Si une source est déjà active, choisissez d’archiver la nouvelle ou de remplacer l’ancienne.

Une seule source Datarc est active pour l’équipe. Le menu de sa ligne permet de remplacer sa clé ou de l’archiver. Le remplacement utilise la même boîte de dialogue : le nom, l’adresse et le compte sont en lecture seule et vous saisissez seulement la nouvelle clé ; la clé actuelle reste utilisée jusqu’à l’enregistrement. Pour une autre adresse, ajoutez une nouvelle source de données et archivez l’ancienne. Affichez les sources archivées pour retrouver une connexion à réactiver. Après un remplacement, vérifiez une requête réelle et les tâches planifiées qui utilisaient la source.

## Choisir les données d’une conversation

Lorsque le chat demande un espace de travail Datarc, choisissez parmi ceux qui vous sont accessibles. Mémorisez le choix si vous souhaitez en faire la valeur par défaut. L’espace Bowhead détermine qui collabore. L’espace de travail Datarc détermine le périmètre de la requête dans la limite de vos droits. Si une source manque, vérifiez l’équipe, la connexion active et les droits Datarc. [Lancer une analyse](getting-started.fr-FR.md)

## Utiliser les données de plusieurs espaces de travail

Une même question peut utiliser plusieurs espaces de travail Datarc auxquels vous avez accès, par exemple « Compare les ventes du mois dernier dans Retail et Online ». L’assistant lit chaque espace de travail séparément et indique de quel espace provient chaque chiffre. Si l’espace de travail sélectionné ne contient pas les données demandées, l’assistant peut aussi consulter un autre espace de travail qui vous est accessible et nomme cette source dans sa réponse.

Lire un autre espace de travail de cette façon ne change pas l’espace de travail sélectionné pour la conversation. Pour utiliser un autre espace de travail pour vos prochaines questions, demandez à y passer ; précisez qu’il faut le mémoriser si vous voulez en faire votre choix par défaut. Le fonctionnement est le même dans le chat, les tâches planifiées et les canaux de messagerie.

Chaque espace de travail est interrogé séparément et les résultats sont combinés ensuite. Des indicateurs de même nom peuvent avoir des définitions différentes selon l’espace de travail : vérifiez-les avant de les comparer.
