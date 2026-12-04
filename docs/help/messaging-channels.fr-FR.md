# Connecter un canal de messagerie d’équipe

Les propriétaires et administrateurs ouvrent le canal voulu dans **Paramètres de l’équipe → Canaux de messagerie**. Suivez les étapes affichées pour le déploiement. Si le canal exige un rappel, configurez une adresse accessible au service externe. [Configurer les adresses d’accès public](public-entries.fr-FR.md)

Les **Canaux connectés** sont activés et opérationnels. Dans **Canaux disponibles**, commencez ou poursuivez une configuration, ou vérifiez l’état d’un canal activé. Les canaux **Bientôt disponibles** ne sont pas encore configurables.

- **Feishu.** Configurez une application Feishu interne par équipe. En mode Webhook, copiez les URL de **Vérifier la configuration** dans la console Feishu. Choisissez l’envoi au serveur du développeur dans la configuration des événements et celle des rappels, puis collez chaque URL dans le champ **URL de requête** correspondant. Feishu doit pouvoir joindre l’adresse HTTPS. Pour la connexion persistante, sélectionnez la connexion persistante pour les deux abonnements dans la console Feishu, laissez les URL de requête vides et autorisez les connexions sortantes de Bowhead. Une modification des identifiants relance uniquement la connexion Feishu. Les requêtes Web, les réponses en cours et les tâches planifiées continuent. Les membres peuvent confirmer la liaison dans le bot lorsque la redirection d’autorisation est inaccessible sur l’intranet.
- **Slack.** Configurez l’application Slack, enregistrez le rappel du bot et installez-le dans l’espace Slack voulu. Testez un message direct ou une mention dans un fil. L’autorisation MCP personnelle de Slack suit une procédure distincte.
- **Microsoft Teams.** Configurez le bot Azure, enregistrez l’adresse HTTPS externe complète avec le préfixe de déploiement et publiez l’application pour les conversations privées du locataire.

Le bot vérifie d’abord l’adresse professionnelle Feishu, puis l’autre adresse de l’annuaire si nécessaire. Il associe le premier compte Bowhead actif de cette équipe dont l’adresse vérifiée correspond. Si l’association automatique échoue, la carte privée affiche les adresses consultées. Si une association existante bloque le premier compte correspondant, confirmez l’association manuellement.

Feishu utilise l’espace sélectionné dans cette conversation tant que vous y avez accès. Sinon, Feishu ouvre le dernier espace enregistré dans Bowhead Web s’il est accessible dans cette équipe, ou le premier espace accessible dans la liste. Envoyez `/space` pour en changer. Le bot confirme le nom du nouvel espace.

Après la première association de votre compte, le bot indique l’espace utilisé avant de traiter votre première question.

Sur les pages Slack et Teams, une barre d’enregistrement apparaît en bas dès qu’une valeur change ; choisissez **Enregistrer** pour l’appliquer. Quitter la page avec des modifications non enregistrées demande d’abord une confirmation. Un secret enregistré n’est plus jamais affiché : le champ indique **Enregistré**, **Remplacer** permet d’en saisir un nouveau et **Garder la valeur enregistrée** annule ce choix. S’il manque un champ pour activer la connexion, **Enregistrer** l’indique sous ce champ.

Testez avec un compte membre autorisé et consultez le statut du canal. Les messages sont associés à l’équipe Bowhead configurée et respectent les droits du membre.

Pour les questions sur les données, vérifiez que votre compte associé a accès à l’espace de travail Datarc concerné. Dans une discussion privée Feishu, Bowhead met à jour la carte de suivi lorsque Feishu le permet. Pour un choix unique compatible, utilisez les boutons ou le menu déroulant. Pour les autres questions ou une approbation, le lien de la carte ouvre la conversation d’origine dans Bowhead. Dans un groupe, seule la personne qui a posé la question voit l’invite.

Si vous supprimez une conversation Slack dans Bowhead, le prochain message envoyé au bot dans le même fil Slack démarre une nouvelle conversation dans Bowhead.

Envoyez `/clear` pour supprimer votre conversation Bowhead actuelle. Le bot vous indique l’espace actuel. Votre prochain message ordinaire y lance une nouvelle conversation. Si une tâche est en cours, attendez sa fin avant de renvoyer `/clear`. Dans les groupes Feishu où le bot peut répondre, mentionnez-le avec la commande. Il vous envoie la confirmation en privé.

Lorsqu’une tâche livre un fichier PDF, Word, Excel, PowerPoint ou CSV, le bot répond avec la pièce jointe dans la conversation Feishu d’origine. Cela vaut aussi pour les groupes où l’équipe a autorisé les réponses publiques. Si le fichier dépasse 30 Mo ou si l’envoi échoue, choisissez **Télécharger dans Bowhead** si le bouton apparaît. Sinon, ouvrez la conversation d’origine dans Bowhead et téléchargez le fichier indiqué depuis les **Résultats**. Pour envoyer des pièces jointes, accordez à l’application Feishu le droit d’importer des fichiers (`im:resource` ou `im:resource:upload`), puis publiez l’application.

## Utiliser la conversation privée Teams

1. Envoyez un message au bot et connectez-vous à Teams si nécessaire. Ouvrez **Associer Teams**, connectez-vous au compte Bowhead correspondant à votre adresse professionnelle et confirmez. Le lien expire dans dix minutes. Les membres précédemment associés par e-mail confirment une fois. Renvoyez ensuite votre question dans Teams.
2. Choisissez l’espace de votre question. Envoyez `/space` pour changer d’espace avant la question suivante. Chaque espace conserve sa conversation. Revenez dans l’espace précédent pour recevoir un résultat qui y est en attente.
3. Sélectionnez les réponses ou saisissez le texte demandé sur la carte. **Envoyer et continuer** reprend la tâche initiale. Si vous avez déjà répondu sur le Web, la première réponse est conservée. Quand la carte renvoie à Bowhead Web, ouvrez-y la conversation d’origine.
