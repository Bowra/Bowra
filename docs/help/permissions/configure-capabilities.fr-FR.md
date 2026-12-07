# Configurer les capacités d’un Agent

Ce guide aide une équipe à activer un Agent intégré ou ajuster son comportement pris en charge. Les Agents créés par les membres sont maintenus et publiés par leurs auteurs.

## Créer avec l’IA un assistant textuel

Si la vérification de brouillons IA est disponible, précisez que l’assistant travaille uniquement avec vos textes, sans requêtes de données ni accès web.

1. Vérifiez objectif et instructions.
2. Confirmez l’absence de besoin d’outils ou de Skills et le périmètre limité au texte fourni.
3. Choisissez **Créer un Agent**. Après modification du brouillon, enregistrez, vérifiez et confirmez de nouveau.

Pour des requêtes, fichiers ou scripts sans outil adapté, configurez les ressources ou passez en manuel. Une liste d’outils vide ne permet pas ces tâches. Si le brouillon IA textuel est indisponible, suivez les options manuelles proposées.

## Créer manuellement un assistant limité au texte fourni

Si votre équipe autorise les Agents limités au texte, la section vide **Ce qu’il peut utiliser** indique « Aucun plugin, outil ou skill pour l’instant. Vous pouvez ne rien choisir s’il ne traite que le texte que vous lui fournissez. » Vous pouvez alors créer un assistant de résumé, traduction ou révision :

1. Indiquez le nom affiché, la description en une ligne et des instructions limitant l’usage à votre contenu.
2. Ne choisissez aucun plugin, outil ni skill, et cochez « Je confirme que cet Agent traite uniquement le texte que je fournis et ne lit aucune source externe. »
3. Choisissez **Créer un Agent privé**. Vous seul pouvez utiliser le nouvel Agent.

Les modifications ultérieures dans **Configurer** suivent la même règle : enregistrer un Agent sans plugin, outil ni skill demande la même confirmation. Un Agent déjà publié ainsi est considéré comme confirmé, et les autres changements, comme son nom, s’enregistrent directement ; si vous ajoutez une ressource puis retirez tout, la confirmation est redemandée.

Si votre équipe ne l’autorise pas, l’état vide indique seulement d’en choisir au moins un, et la création comme l’enregistrement demandent au moins un plugin, outil ou skill. Sans ressources, l’assistant ne peut ni interroger les données, ni accéder aux services externes, ni exécuter des scripts ; ajoutez les ressources autorisées nécessaires.

## Activer ou désactiver un Agent intégré

Propriétaires et administrateurs ouvrent **Agents → Mes agents → Agents intégrés** (un onglet du groupe **Équipe** ; **⋯ → Gérer les agents intégrés** dans l’en-tête du Marché et des Classements l’ouvre aussi) et utilisent l’interrupteur de la ligne souhaitée. Lisez les conséquences si une confirmation apparaît. Attendez la mise à jour de l’état affiché. **Paramètres système** et **Personnalisé** permettent de repérer les adaptations de l’équipe.

La page contient uniquement les Agents fournis avec le produit. Les Agents créés, partagés ou obtenus ailleurs se gèrent sur leurs propres pages. Certains portent des capacités essentielles, comme l’unique Agent rédigeant les rapports du canevas : leur désactivation explique d’abord les conséquences. Elle concerne seulement l’équipe actuelle et reste réversible. Lorsque le **Consultant en présentations stratégiques** est désactivé, l’**Analyste de données et calculs** crée les nouvelles présentations.

La liste comprend aussi **Coach** et l’**Agent de configuration**. Pour ces deux Agents, vous pouvez seulement les activer ou les désactiver et modifier leur nom et leur description. La boîte de dialogue masque les autres champs, car leur modèle, leurs Skills et leurs instructions sont fixés par le produit. Un Agent intégré désactivé n’apparaît plus dans la place de marché ni dans la liste @ du Chat, et ne reçoit plus de nouvelles tâches. Si vous modifiez un champ qu’un Agent n’autorise pas, l’enregistrement échoue et le message indique ce champ.

Si la configuration a changé entre-temps, la page recharge la dernière et réapplique votre action sans écraser les réglages récents. Si elle change encore immédiatement, un message vous invite à réessayer.

## Définir les limites d’exécution

La création et la configuration des Agents utilisent ces limites d’équipe, sans nombre d’étapes distinct par Agent.

Les propriétaires et administrateurs de l’équipe définissent les limites de tous les agents de l’équipe, intégrés et personnalisés, dans **Paramètres de l’équipe › Limites d’exécution** (groupe « IA et données », après « Modèles ») :

- **Durée maximale d’un tour** : durée maximale d’un tour de conversation. La valeur par défaut est de 30 minutes ; vous pouvez choisir de 10 minutes à 10 heures. Les agents s’arrêtent 5 minutes avant pour laisser le temps d’écrire la réponse.
- **Durée d’un appel au modèle** : suit par défaut le temps restant de l’Agent. Choisissez **Au plus** pour fixer une limite plus courte de 30 à 36 000 secondes. Cela ne prolonge pas le tour ; le délai de la connexion au modèle reste applicable.
- **Limite d’étapes par tâche** : nombre d’étapes qu’un agent peut effectuer pour une tâche. La valeur par défaut est **Illimité**. Un agent qui ne produit aucun nouveau résultat pendant plusieurs étapes est arrêté automatiquement ; une limite d’étapes est donc rarement nécessaire.
- **Appels d’outils par tour** : nombre total d’appels d’outils de tous les agents dans un tour. La valeur par défaut est 300 ; chaque outil compte de la même façon.
- **Appels au modèle par tour** : nombre total d’appels au modèle de Lead et de tous les assistants dans un tour, y compris leur coordination et la rédaction de documents. La valeur par défaut est **Au plus 200** ; vous pouvez choisir **Illimité** ou 1–10 000. Les assistants s’arrêtent 2 appels avant la limite pour que Lead puisse encore rédiger la réponse à partir de leurs résultats ; avec 1 ou 2, les assistants ne peuvent pas s’exécuter. Cette limite diffère de la limite d’étapes par tâche, qui borne chaque agent séparément.

1. Ouvrez **Paramètres de l’équipe › Limites d’exécution**.
2. Modifiez les valeurs voulues. Une valeur hors limites affiche la plage autorisée sous le champ, et Enregistrer reste indisponible.
3. Choisissez **Enregistrer**. Les limites s’appliquent dès le tour suivant ; les tours en cours ne sont pas concernés. Pour revenir aux valeurs par défaut, choisissez **Rétablir les valeurs par défaut**.

Lorsqu’une limite est atteinte, l’agent s’arrête et indique ce qui est terminé et ce qui reste ; la conversation le marque **Partiellement terminé**. Répondez « continuer » pour qu’il poursuive. Des limites plus élevées permettent d’en faire plus par tâche, mais l’attente et la consommation augmentent.

## Définir les limites du bac à sable et du HTML

Sur la même page, **Paramètres de l’équipe › Limites d’exécution**, les propriétaires et administrateurs peuvent aussi régler :

- **Calculs dans le bac à sable** : durée par défaut (initialement 120 secondes) et durée maximale (initialement 600 secondes). La valeur par défaut ne peut pas dépasser le maximum. Seul le responsable du déploiement peut augmenter le plafond affiché.
- **Rapports HTML** : taille maximale de chaque fichier HTML intégré, images et données incluses. La valeur initiale est 25 MiB, le maximum 50 MiB. Les fichiers volumineux et les tableaux complexes nécessitent plus de mémoire et de temps de traitement dans le navigateur. Les valeurs d’équipe enregistrées et les valeurs du déploiement restent applicables. Augmentez ce champ et enregistrez-le si une ancienne limite bloque l’aperçu. Ce réglage limite le fichier, pas les tokens produits par le modèle.

La page affiche les valeurs du déploiement et les plages autorisées. Après modification, choisissez **Enregistrer les limites du bac à sable et du HTML**. Pour rétablir l’héritage, choisissez **Utiliser les valeurs du déploiement**, vérifiez les valeurs proposées, puis enregistrez. L’exécution des tâches et le bac à sable/HTML s’enregistrent séparément. En cas de modification simultanée, vos saisies sont conservées ; abandonnez-les et rechargez les réglages avant une nouvelle modification.

Les changements du bac à sable s’appliquent aux nouvelles tâches. Les tâches en cours gardent leurs limites initiales. Les aperçus HTML utilisent le réglage de l’équipe du rapport au prochain chargement. Augmenter la durée aide un calcul lent, mais ne répare pas un service indisponible. Vérifiez toute exécution au résultat inconnu avant de réessayer.

## Responsabilités et Skills automatiques

1. Choisissez **Configurer** sur l’Agent intégré. Le formulaire regroupe **Nom et objectif**, **Exécution** et **Consignes de l’équipe** ; les actions restent visibles pendant le défilement.
2. Modifiez nom affiché, description d’orientation ou consignes d’équipe lorsque c’est proposé.
3. Choisissez sa responsabilité principale et les Skills à lire automatiquement.
4. Si nécessaire, ajustez **Niveau du modèle**, propre à cet Agent. Les étapes, la durée et les appels d’outils se règlent pour tous les agents dans **Paramètres de l’équipe › Limites d’exécution** ; voir « Définir les limites d’exécution ».
5. Enregistrez, rouvrez et vérifiez.
6. Testez une tâche du périmètre avec un compte autorisé pour l’espace et les données.

Ouvrez **⋯ → Rétablir les valeurs par défaut** sur une ligne personnalisée pour annuler les adaptations de l’équipe.

Si l’enregistrement échoue à cause d’une version modifiée, réessayez sur la dernière configuration. Si le service n’est pas prêt ou est indisponible, demandez à l’administrateur système de vérifier la mise à niveau, puis réessayez après rétablissement. Si l’Agent a été retiré, sa ligne disparaît et aucune action n’est nécessaire. Lorsque les paramètres ne peuvent pas être lus de façon fiable, la page bloque les changements pour éviter de prendre les valeurs du produit pour celles de l’équipe.

Responsabilités et Skills aident à sélectionner l’Agent. Ils n’accordent pas d’autorisation sur les données et ne garantissent pas la configuration d’un outil externe. Les outils, formats de sortie et appels entre Agents définis par le produit ne peuvent pas être remplacés librement ici.

Dans les détails de l’exécution, **Créer une nouvelle présentation** crée un nouveau PPTX modifiable à partir du contenu fourni. **Modifier un document modèle** prépare un brouillon privé à partir d’un modèle PPTX ou DOCX importé pris en charge ; Word nécessite l’activation de la fonction. Relisez le brouillon dans le Canvas, puis confirmez la publication. Le choix Word seul publie uniquement le fichier Word ; un PDF facultatif provient du même fichier source relu. L’export d’un rapport existant du Canvas reste une action distincte.

### Configurer sur la page de l’Agent

Si un clic sur une ligne de la liste ouvre la page de l’Agent au lieu d’une fenêtre de configuration, procédez ainsi :

1. Dans **Mes agents → Agents intégrés**, choisissez la ligne de l’Agent pour ouvrir sa propre page ; **‹ Agents intégrés** en haut à gauche ramène à la liste. L’en-tête de la page affiche son nom, avec **Personnalisé** ou **Désactivé** en dessous si votre équipe l’a modifié ou désactivé.
2. Sous **Nom et objectif**, modifiez **Nom affiché** et **Quand faire appel à lui**. L’assistant principal s’appuie sur ce texte pour décider s’il lui demande de l’aide ; 200 caractères maximum.
3. Sous **Ce qu’il peut utiliser**, consultez ses outils, regroupés par plugin d’origine. Ils ne peuvent pas être modifiés ; pour utiliser d’autres outils, créez un agent dans **Mes agents**.
4. À côté de **Skills**, choisissez **Ajouter des skills**, recherchez ou filtrez par **Skill intégré** ou **Skill d’équipe**, cochez les skills puis choisissez **Terminé**. Seuls les skills disponibles pour toute l’équipe sont proposés ; **Annuler** ne change pas la sélection. Choisissez **Retirer** pour un skill dont l’Agent n’a plus besoin.
5. Si nécessaire, ajustez **Responsabilité principale** et **Niveau du modèle** sous **Exécution**, ainsi que **Complément d’équipe** sous **Consignes d’équipe** (il s’ajoute après les instructions d’origine sans les remplacer).
6. Quand la barre d’enregistrement apparaît en bas de la page, choisissez **Enregistrer** ; **Abandonner** rétablit les dernières valeurs enregistrées. Si vous quittez la page avec des modifications non enregistrées, elle vous demande d’abord si vous voulez les abandonner.
7. **Désactiver**, **Activer** et **Rétablir les valeurs par défaut** se trouvent dans le menu **⋯** de l’en-tête. Enregistrez ou abandonnez les modifications en cours avant de rétablir les valeurs par défaut.

La page de l’**Agent de configuration** comporte une section de plus sous **Ce qu’il peut utiliser** : **Paramètres qu’il peut modifier** liste les types de paramètres qu’il peut modifier pour les membres, comme l’apparence, la langue des réponses et les préférences d’espace. L’interrupteur de chaque ligne active ou désactive un type pour l’équipe. Bowra demande d’abord une confirmation et liste les agents et tâches planifiées concernés ; le changement est enregistré dès que vous confirmez, sans passer par la barre d’enregistrement en bas de la page. Une fois un type désactivé, l’Agent de configuration ne le modifie plus pour personne.

Les champs laissés vides suivent la valeur par défaut du système, y compris lors des mises à jour. Si l’enregistrement échoue, la barre d’enregistrement en indique la raison ; si un champ précis doit être corrigé, l’explication apparaît sous ce champ, par exemple lorsque **Quand faire appel à lui** contient des mots comme « en priorité » ou « doit » qui orientent l’assistant principal vers cet Agent.

## Trouver le responsable d’une activation

| Besoin                                                                                            | Responsable                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Modèle, recherche ou génération d’images                                                          | Propriétaire ou administrateur, **Paramètres de l’équipe → Modèles**                                                                                                                                               |
| Connexion d’équipe                                                                                | Propriétaire ou administrateur, **Centre des capacités → Connexions → Connexions d’équipe**                                                                                                                        |
| Source de données Datarc (choisir et interroger un espace de travail Datarc dans la conversation) | Propriétaire ou administrateur, **Centre des capacités → Connexions → Connexions d’équipe → Services intégrés**, **Source de données d’équipe** du bloc **Datarc** ; chaque membre garde ses propres autorisations |
| Connexion d’outil Datarc affectée à un Agent                                                      | Propriétaire ou administrateur, **Centre des capacités → Connexions → Connexions d’équipe → Services intégrés** ; puis la sélectionner dans **Ce qu’il peut utiliser** de l’Agent                                  |
| Instructions ou Skills d’un Agent créé par un membre                                              | Auteur de l’Agent                                                                                                                                                                                                  |
| Capacité absente du produit                                                                       | Responsable du produit                                                                                                                                                                                             |

La page de détails d’un Agent indique d’abord ce qu’il peut faire pour vous, les questions que vous pouvez lui poser, qui le fournit, avec quels droits il travaille et ce qu’il peut modifier. L’état de vérification, les preuves d’implémentation et la disponibilité de chaque responsabilité (Outcome) se trouvent en bas de page dans **Détails techniques**, replié par défaut, pour les administrateurs et les créateurs. Un plugin d’équipe regroupe Tools et Skills sélectionnables par les auteurs. Ni une responsabilité ni un plugin ne remplace les autorisations des fonctionnalités, outils ou données.

## Gérer les Skills de l’équipe

Les propriétaires et administrateurs ouvrent **Centre des capacités → Skills** et sélectionnent l’onglet **Skills de l’équipe** sous l’en-tête (**Gérer les skills de l’équipe** sur la carte Skills de la vue d’ensemble l’ouvre aussi). Consultez les approbations de partage en attente et la liste publiée. Utilisez les actions proposées pour partager, activer, désactiver ou supprimer. Vérifiez les effets indiqués sur le travail en cours ou planifié avant une désactivation ou une suppression. Vos propres Skills restent dans l’onglet **Tous les Skills**, sous **Les miens**.
