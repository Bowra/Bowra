# Utiliser les Skills

Un Skill est une méthode écrite pour un type de tâche, comme un format de rapport ou une liste de contrôle d’analyse. Les agents le lisent quand la tâche le demande. Ouvrez **Centre des capacités → Skills**. **Tous les Skills** liste les Skills que vos propres conversations peuvent utiliser. **Skills de l’équipe** liste les Skills de votre équipe ; les propriétaires et administrateurs les y gèrent.

## Importer ou créer un Skill

- **Importer un Skill** accepte un paquet ZIP ou un fichier Markdown.
- **Nouveau Skill** en rédige un avec vous. Vous pouvez aussi demander à l’IA, dans une conversation, de créer un Skill à partir de ce que vous venez de faire.

Vous pouvez conserver jusqu’à 30 Skills personnels, pour 100 MB au total. La ligne en haut à droite de la liste indique les deux, par exemple « 42 MB sur 100 MB utilisés · 8 sur 30 Skills ». Une fois une limite atteinte, un import ou un enregistrement s’arrête et indique la limite atteinte. Supprimez les Skills que vous n’utilisez plus, puis réessayez.

## Groupes

La liste comporte ces groupes :

- **Mes Skills** : les Skills que vous avez importés ou créés. Chaque ligne indique la taille du Skill en MB.
- **Partagés par votre équipe** : les Skills d’équipe partagés avec vous.
- **Méthodes d’analyse**, **Documents et exportation**, **Design et visuels** et **Aides de la plateforme** : les Skills intégrés.
- **Assistant de paramètres uniquement** : voir plus bas.

Les groupes intégrés sont repliés au départ. Une recherche ou un filtre les ouvre.

## Ce que change un interrupteur

Chaque interrupteur ne concerne que vos propres conversations. Les autres membres gardent leurs propres choix.

- Un Skill activé peut être lu par les conversations ordinaires quand la tâche le demande. Vous pouvez aussi le demander par son nom.
- Les agents créés par votre équipe doivent recevoir le Skill séparément : directement, par un plugin ou comme méthode en lecture seule autorisée.
- Lire un Skill ne lui permet pas d’exécuter des scripts.
- Quand l’équipe désactive un Skill d’équipe, sa ligne indique **Désactivé pour l’équipe**. Votre interrupteur apparaît désactivé et ne peut pas être actionné. Votre propre choix revient quand l’équipe le réactive.

## Activer ou désactiver un groupe

**Tout activer** et **Tout désactiver**, dans la ligne d’un groupe, agissent sur les Skills listés dans ce groupe ; une recherche ou un filtre les restreint donc. Avant de désactiver un Skill marqué **essentiel**, la page demande confirmation, un par un comme avec **Tout désactiver** : sans lui, les tâches d’analyse de vos conversations peuvent perdre en qualité.

## Trouver un Skill

- La recherche porte sur le titre, la description et l’identifiant.
- **Catégorie** affiche un seul groupe.
- **État** affiche les Skills **Activés**, **Désactivés** ou **À traiter**.

Un Skill est à traiter quand :

- un import doit être corrigé ;
- sa version d’équipe est plus ancienne que votre copie ;
- une soumission a été rejetée ;
- un Skill d’équipe d’un collègue porte déjà son nom.

L’adresse de la page conserve votre recherche et vos filtres : après un rechargement ou un retour, la même liste s’affiche. Elle conserve aussi le Skill ouvert : il reste ouvert après un rechargement, et le bouton Retour du navigateur le ferme sans changer les filtres.

## Votre copie et la version d’équipe

Soumettre un Skill à l’équipe, ou copier un Skill d’équipe comme le vôtre, laisse un Skill personnel et un Skill d’équipe portant le même nom. Vos conversations lisent toujours votre propre copie, même désactivée. La liste n’affiche donc que votre ligne, avec l’état côté équipe :

- **Synchronisé avec l’équipe**
- **Version d’équipe en retard** : vous avez modifié votre copie après l’approbation.
- **En attente d’approbation**, **Rejeté**
- **Mise à jour en attente d’approbation**, **Mise à jour rejetée**
- **Ce nom de Skill appartient déjà à un membre de l’équipe** : vos conversations ne peuvent pas lire le Skill de ce collègue. Renommez votre copie pour utiliser les deux.

Ouvrez la ligne pour voir quelle copie vos conversations utilisent et quand la version d’équipe a été mise à jour. **Ouvrir la version d’équipe** affiche la version d’équipe. Les autres membres continuent d’utiliser la version d’équipe.

## Skills d’équipe

Les propriétaires et les administrateurs gèrent les Skills de l’équipe dans **Skills d’équipe**.

- **En attente d’approbation**, en haut, liste les Skills et les mises à jour soumis par les membres. Si vous ouvrez la page depuis une notification d’approbation, la carte concernée est mise en évidence et affiche son contenu.
- Le tableau en dessous compte une ligne par Skill : qui il atteint (toute l’équipe, des personnes désignées ou seulement son créateur), les Agents qui l’utilisent, qui l’a modifié en dernier et quand, l’interrupteur d’équipe et **⋯** avec Partager, Copier dans mes Skills et Supprimer.
- L’**interrupteur d’équipe** s’applique à toute l’équipe : désactivé, personne dans l’équipe ne peut utiliser le Skill. Si votre équipe vérifie d’abord l’impact, la désactivation ou la suppression liste les Agents et les tâches planifiées concernés avant tout changement.
- Une première soumission renvoyée n’est pas dans le tableau. Choisissez **État → Renvoyés** pour voir le motif ; elle ne peut qu’être supprimée.
- Ouvrir une ligne ouvre le Skill avec le même interrupteur d’équipe et **⋯**, ainsi que l’audience, l’approbation (par qui et quand) et la dernière modification. Ce qu’un administrateur y change s’applique aussitôt à toute l’équipe.
- La recherche et les filtres **État** et **Audience** sont eux aussi conservés dans l’adresse de la page.

## Assistant de paramètres uniquement

Les Skills de l’assistant de paramètres sont listés en lecture seule à la fin, sans interrupteur : seul cet assistant les utilise. Les propriétaires et administrateurs choisissent les paramètres qu’il peut modifier dans **Agents intégrés › Assistant de paramètres**.
