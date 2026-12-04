# Utiliser les plugins de l’équipe

Un plugin est une sélection réutilisable de Tools et de Skills. Les administrateurs d’équipe lui donnent un nom et une description, puis choisissent les ressources disponibles. Par exemple, un plugin « Recherche » peut réunir des outils de recherche web et un Skill de recherche.

Les noms intégrés sont en anglais par défaut et utilisent les libellés chinois disponibles lorsque la langue de l’interface est le chinois. Les noms que vous donnez à vos propres Tools, Skills, plugins et agents restent inchangés.

## Consulter et utiliser

Les propriétaires et administrateurs peuvent ouvrir **Centre des capacités → Plugins** pour consulter les sélections de l’équipe et leur contenu. Ils y voient aussi les plugins d’équipe désactivés, marqués **Désactivé pour l’équipe**. Lors de la création ou de la modification de votre Agent, ouvrez **Skills et outils**, sélectionnez un plugin et enregistrez. Vous pouvez également sélectionner individuellement des Tools et Skills.

L’Agent utilise le contenu le plus récent à sa prochaine exécution. Une exécution en cours conserve sa sélection initiale. Si un plugin est désactivé, les Agents qui l’utilisent continuent de fonctionner, sans les Tools et Skills qu’il apporte ; les Tools sélectionnés individuellement ne sont pas concernés.

Un plugin facilite la sélection des ressources. L’exécution d’un Tool ou d’un Skill dépend toujours de leur disponibilité et des autorisations de l’utilisateur actuel, de l’Agent et de la ressource.

Lorsque Coach est disponible, demandez dans le chat « Ajoute Connaissances d’équipe Notion à mon agent de recherche. » Coach ajoute le plugin d’équipe activé au brouillon de votre agent. Publiez le brouillon depuis l’onglet **Publication** pour utiliser la modification. Si la connexion doit être autorisée ou le plugin configuré, un administrateur d’équipe s’en charge au préalable.

## Répondre à partir des pages Notion de l’équipe

Les responsables et administrateurs d’équipe peuvent choisir **Connaissances d’équipe Notion** dans **Commencer à partir d’un modèle** lors de la création d’un plugin d’équipe. Sélectionnez une source Notion de l’équipe. Dans les sources d’outils, autorisez et activez la source, puis importez les outils de recherche et de lecture de pages. Vous pouvez aussi importer la requête de base de données si elle est disponible. Vérifiez la source et les outils avant d’enregistrer. Utilisez un compte Notion dont le contenu accessible peut être partagé avec les membres concernés.

Ajoutez le plugin à votre agent, puis posez une question sur une décision de projet ou collez un lien de page Notion. L’agent fournit des liens vers les pages qui étayent sa réponse. Pour ouvrir un lien, votre compte Notion doit disposer de l’accès. Si la connexion prend fin ou si le compte ou l’espace de travail change, demandez à un administrateur de vérifier la connexion et les outils sélectionnés dans le plugin.

## Désactiver des plugins et des outils intégrés

- **Plugins** : chaque plugin a un interrupteur **Usage personnel** qui ne s’applique qu’à vous ; la notification en bas permet d’annuler. Les responsables et administrateurs d’équipe voient aussi un interrupteur **Équipe**. Activer ou désactiver l’interrupteur **Équipe** demande d’abord une confirmation : pour désactiver, Bowra liste les agents concernés (y compris les agents intégrés) et les tâches planifiées ; pour activer, il indique que les agents de l’équipe pourront l’utiliser et liste les agents et tâches planifiées qui l’incluent déjà. Le changement s’applique dès leur prochaine exécution. Quand l’équipe désactive un plugin, les membres ne peuvent pas le réactiver pour eux-mêmes. Pour un plugin que ce déploiement ne fournit pas, les deux interrupteurs sont désactivés et inutilisables. Dans les deux cas, la raison s’affiche sous la description du plugin.
- **Outils intégrés** : dans **Centre des capacités → Outils**, les outils intégrés sont regroupés par usage. Les responsables et administrateurs d’équipe peuvent activer ou désactiver chacun d’eux. Un outil désactivé n’est plus disponible pour aucun agent, même via un plugin. Activer ou désactiver un outil demande d’abord une confirmation qui liste les agents et tâches planifiées qui l’incluent ; pour un outil qui écrit ou envoie du contenu à l’extérieur (envoyer un e-mail, écrire dans Google Docs, etc.), la même confirmation indique aussi le risque. Sélectionnez **Détails** sur un outil pour voir à quoi il sert et, pour les responsables et administrateurs, quels agents et tâches planifiées l’utilisent ; l’option **Toujours confirmer** y est déjà enregistrée, mais ne prend effet qu’une fois la confirmation par appel disponible.
- Désactiver ne modifie jamais la configuration d’un agent ; réactiver rétablit tout automatiquement.

## Gérer les plugins

La liste existante apparaît dans **Paramètres de l’équipe → Plugins**. Si elle est vide, choisissez **Créer un plugin** en haut à droite. Sélectionnez le nom d’un plugin pour le modifier ou **Annuler** pour revenir à la liste. Saisissez un nom et une description, sélectionnez des Tools et Skills, puis enregistrez. Lorsqu’une connexion intégrée propose un modèle, comme Shopify, choisissez-le sous **Partir d’un modèle** pour préremplir le formulaire ; rien n’est enregistré avant que vous enregistriez.

Les outils et les compétences sont présentés par groupes : un groupe par connexion d’outils d’équipe (sources d’outils de l’équipe et connexions tierces intégrées activées), puis les outils intégrés regroupés comme sur la page Outils, et enfin les compétences. Chaque groupe indique combien d’éléments sont sélectionnés, et les groupes qui contiennent déjà une sélection s’ouvrent automatiquement. Utilisez le champ de recherche pour trouver un élément par nom, usage ou source. Un élément impossible à sélectionner indique pourquoi ; lorsqu’un administrateur peut corriger le problème, par exemple en confirmant la catégorie d’un outil, la raison renvoie vers ce paramètre. Si un outil ou une compétence du plugin n’est plus disponible, il apparaît en haut sous **Sélections qui ne sont plus disponibles** ; désélectionnez-le, puis enregistrez.

La modification d’un plugin actualise les ressources des Agents concernés à leur prochaine exécution. Avant de le désactiver, prévenez les propriétaires des Agents pour qu’ils adaptent leur configuration.

Pour supprimer définitivement un plugin, choisissez **Supprimer** dans son entrée, vérifiez le nombre d’Agents concernés et confirmez. Ses Tools et Skills sont immédiatement retirés de leurs prochaines exécutions ; les exécutions en cours conservent leur sélection initiale. Les brouillons d’Agents perdent également cette sélection. Les anciennes versions restent consultables, mais restaurer une version ne resélectionne pas un plugin supprimé.

Un **Outcome** décrit le résultat qu’un Agent promet, comme « écrire un rapport ». Il est distinct de la sélection de ressources d’un plugin.
