# Modifier un fichier Word dans les résultats

Lorsque vous affichez un fichier Word (.docx) dans les **Résultats**, vous voyez ses pages mises en page. Si vous pouvez modifier le fichier, **Modifier** apparaît au-dessus de l’aperçu : vous pouvez alors changer le texte des paragraphes du corps du document et des cellules de tableau sans le télécharger.

## Afficher un fichier Word

- La première fois qu’une version est ouverte, ses pages doivent être générées. En attendant, la vue de lecture s’affiche, avec « Rendu des pages… » au-dessus ; les pages la remplacent ensuite.
- Si les pages ne peuvent pas être générées, la vue de lecture reste affichée, et vous pouvez toujours lire et télécharger le fichier.

## Qui voit Modifier

**Modifier** n’apparaît que si vous pouvez enregistrer une nouvelle version du fichier :

- vous êtes propriétaire de cette conversation et pouvez écrire dans son espace ;
- le fichier a été livré dans cette conversation, ou vous l’avez importé. Les documents modèles n’ont pas de bouton **Modifier**.

Si le bouton n’apparaît pas, vous ne pouvez pas modifier les fichiers de cette conversation. Pour modifier sur téléphone, voir « Modifier sur téléphone » ci-dessous.

## La disposition de l’éditeur

**Modifier** ouvre l’éditeur en plein écran.

- **Barre du haut** : le nom du fichier, l’état de l’enregistrement (par exemple « Modification · à partir de la version 2 »), **Abandonner les modifications**, **Enregistrer une nouvelle version** (**Enregistrer comme nouveau fichier** pour un fichier importé) et **Quitter la modification** ; après un enregistrement, **Continuer la modification** apparaît aussi.
- **Barre d’outils** : annuler, rétablir, le zoom (Ajuster à la page / 100 % / 150 %), l’élément sélectionné, ce que vous pouvez en faire (par exemple **Annuler cette modification** ou **Télécharger le fichier**) et une brève indication.
- **Plan à gauche** : les titres du document, chacun avec son niveau et sa page ; un point signale un titre sous lequel se trouvent des modifications non enregistrées. Choisissez un titre pour vous y rendre. Dans une fenêtre étroite où un panneau est ouvert, le plan est masqué ; **Plan** dans la barre d’outils le rouvre.
- **Barre d’icônes à droite**, avec trois panneaux fermés par défaut. Un panneau ouvert prend place à côté des pages au lieu de les recouvrir :
  - **Modifications** : toutes les modifications, page par page, chacune avec sa propre annulation.
  - **Sur cette page** : les paragraphes, les cellules de tableau et les éléments non modifiables ici de la page, dans l’ordre de Tab. Au clavier ou avec un lecteur d’écran, vous pouvez choisir les éléments dans cette liste.
  - **Raccourcis** : les touches utilisables pendant la modification, avec des conseils.

Sur ordinateur, l’éditeur PowerPoint utilise la même disposition, avec la liste des diapositives à gauche au lieu du plan : les boutons d’enregistrement sont dans la barre du haut, la liste des modifications dans **Modifications**, ce qui peut être modifié sur la diapositive dans **Sur cette page**, et les indications dans la barre d’outils et dans **Raccourcis**. Sur téléphone, la barre d’enregistrement de PowerPoint affiche « N modifications non enregistrées · Voir les modifications » ; touchez-la pour ouvrir **Modifications**. Pour les étapes de modification d’une présentation, voir [Présentation de la page de conversation](conversation-workbench.fr-FR.md).

## Modifier le texte

1. Cliquez une fois sur un paragraphe ou une cellule de tableau pour le sélectionner, puis cliquez à nouveau, appuyez sur Entrée ou tapez directement (une méthode de saisie comme le pinyin chinois fonctionne aussi) pour le modifier à sa place sur la page. Tab parcourt dans l’ordre les paragraphes et les cellules des pages, et continue sur la page suivante.
2. Dans un paragraphe, Entrée termine la modification, Maj+Entrée ajoute un saut de ligne dans le paragraphe, et Échap garde votre modification et revient à la sélection ; appuyez à nouveau sur Échap pour désélectionner. Vous ne pouvez pas commencer un nouveau paragraphe ici.
3. Une modification courte s’affiche aussitôt dans le paragraphe. Quand une modification ajoute une ligne, le paragraphe est marqué « Non enregistré · numéro · une ligne de plus » et le nouveau texte s’affiche dans une carte, dans la marge de droite ; l’enregistrement remet les pages en forme, et le texte qui suit descend. Dans une fenêtre étroite ou lorsqu’un panneau est ouvert, seul le numéro reste et le texte se trouve dans **Modifications**.
4. Si certains paragraphes ne peuvent pas être repérés sur les pages, l’éditeur vous le signale, et vous les modifiez dans **Sur cette page**.
5. ⌘Z (Ctrl+Z sous Windows) annule la dernière modification et ⇧⌘Z (Ctrl+Y sous Windows) la rétablit ; Page préc. / Page suiv. (fn+↑ / fn+↓ sur un portable Mac) changent de page ; ⌘S (Ctrl+S sous Windows) enregistre.

Le texte en cours de modification s’affiche dans la police de votre navigateur, qui diffère légèrement de la mise en page finale ; ce sont les nouvelles pages après l’enregistrement qui comptent. Le contenu généré d’un paragraphe (un numéro de page, une table des matières ou un renvoi) ne peut être ni supprimé ni ajouté.

## Ce qui ne se modifie pas ici

Les éléments suivants ne peuvent pas être modifiés ici. Quand vous en sélectionnez un, la barre d’outils le marque « Non modifiable ici » et en donne la raison, que **Sur cette page** indique aussi ; **Télécharger le fichier** dans la barre d’outils vous permet de le modifier dans Word :

- les en-têtes et pieds de page ;
- les notes de bas de page et de fin ;
- les paragraphes contenant des modifications suivies (acceptez-les ou refusez-les d’abord dans Word) ;
- le contenu généré qui s’étend sur plusieurs paragraphes ;
- le texte d’un contrôle de formulaire ;
- le texte d’une zone de texte ;
- les parties d’une cellule fusionnée après la première (modifiez la première partie de la cellule fusionnée).

Si le suivi des modifications est activé dans le document, si celui-ci restreint la modification ou s’il est signé numériquement, rien ne peut y être modifié ici. L’éditeur en explique la raison et propose trois façons de continuer : **Télécharger le fichier** et le modifier dans Word (avec le suivi des modifications activé, les modifications suivies sont ainsi conservées) ; **Référencer le fichier entier** et indiquer dans la conversation ce qu’il faut changer, pour que l’IA s’en charge ; ou **Quitter la modification**.

## Enregistrer

- Choisissez **Enregistrer une nouvelle version**. Chaque enregistrement crée une version ; les versions précédentes se téléchargent depuis l’**historique des versions**. Chaque fichier conserve ses 3 dernières versions ; quand un enregistrement cessera d’en conserver une plus ancienne, l’état de l’enregistrement indique laquelle avant que vous n’enregistriez.
- Après l’enregistrement, les pages sont générées à nouveau à partir de la nouvelle version ; en attendant, vos modifications restent affichées telles quelles. Choisissez **Continuer la modification** pour poursuivre sur la nouvelle version, ou **Quitter la modification** pour revenir à la page où vous étiez.
- L’enregistrement d’un fichier importé crée un nouveau fichier nommé « nom d’origine (modifié).docx » et laisse le fichier importé inchangé ; les enregistrements suivants ajoutent des versions au nouveau fichier. Si un tel fichier modifié existe déjà (créé par vous ou par l’IA), l’éditeur vous le signale à l’ouverture, et vous pouvez continuer à modifier celui-ci.
- **Abandonner les modifications** efface toutes les modifications non enregistrées : une seule disparaît aussitôt, et l’avis propose **Annuler** ; s’il y en a plus d’une, une confirmation vous est demandée.
- S’il reste des modifications non enregistrées, quitter de quelque façon que ce soit (Quitter la modification, ouvrir une autre conversation, recharger la page, ou Précédent ou Suivant du navigateur, y compris le geste de retour sur un téléphone) demande d’abord « Quitter la modification ? » en indiquant combien de modifications ne sont pas enregistrées. Un navigateur ancien, ou deux appuis de suite sur Précédent, peut quitter sans demander : enregistrez dès que vous avez terminé.
- Une fois que vous avez enregistré, l’IA lit la version telle que vous l’avez modifiée et sait que ces modifications viennent de vous.

## Quand l’IA a enregistré une version plus récente avant vous

Si l’IA (ou une autre fenêtre de modification) enregistre une version plus récente du fichier pendant que vous le modifiez, votre enregistrement n’écrit rien et n’écrase rien, et toutes vos modifications sont conservées. **Modifications** s’ouvre et indique celles qui peuvent être **réappliquées** sur la version plus récente. Là où la version plus récente a changé le même texte, choisissez **Garder la mienne** (votre texte) ou **Garder la version N** (votre modification est abandonnée). Les modifications réappliquées ne sont pas encore enregistrées : vérifiez-les, puis enregistrez à nouveau. Vous pouvez aussi choisir **Copier mon texte** et vous en occuper vous-même.

Pendant que l’IA travaille dans cette conversation, l’éditeur vous rappelle qu’elle peut enregistrer une nouvelle version.

## Référencer un paragraphe ou des pages dans la conversation

Pour que l’IA ne lise ou ne modifie qu’une partie d’un fichier, référencez cette partie dans la conversation, puis indiquez dans la zone de message ce qu’il faut faire :

- **Référencer cette page** : sous chaque page de l’aperçu des pages dans les **Résultats**, et dans la barre d’outils de l’éditeur quand rien n’est sélectionné. Choisissez-le à nouveau pour retirer la page. Vous pouvez référencer jusqu’à 10 pages d’un même fichier ; la carte du fichier au-dessus de la zone de message indique lesquelles (par exemple « Pages 2, 3 »), et vous pouvez y retirer les pages une à une.
- **Référencer ce paragraphe** / **Référencer cette cellule** : dans la barre d’outils de l’éditeur, quand un paragraphe ou une cellule de tableau est sélectionné.
- Un fichier ne porte qu’un seul type de référence à la fois : référencer un paragraphe remplace les pages référencées du fichier, et référencer une page remplace un paragraphe référencé ; l’avis propose alors **Annuler**.
- Une référence porte sur la version que vous regardiez. L’IA lit le texte de ces pages ou de ce paragraphe dans cette version (les en-têtes et pieds de page font partie du texte d’une page), et non le fichier entier. Les numéros de page sont ceux des pages que vous avez vues ; Word peut répartir les pages un peu différemment.
- Si un paragraphe ou une page référencé n’existe plus au moment de l’envoi (par exemple parce que le fichier a une version plus récente), le message n’est pas envoyé et le brouillon est conservé ; ouvrez le fichier, référencez à nouveau la partie voulue sur ses pages, puis envoyez.

## Commenter et confier les modifications à l’IA

Pour que l’IA modifie plusieurs endroits en une seule fois, choisissez **Commenter** au-dessus de l’aperçu, écrivez des commentaires sur les pages et confiez-les ensemble à l’IA. Le déroulement complet (comment les commentaires arrivent dans la zone de saisie, **Résultat des commentaires** sous la réponse et que faire quand le fichier reçoit une version plus récente) est décrit dans « Commenter et confier les modifications à l’IA » de [Présentation de la page de conversation](conversation-workbench.fr-FR.md). Dans un fichier Word, choisissez l’endroit ainsi :

- **Un paragraphe** : cliquez dessus.
- **Une phrase** : sélectionnez-la dans le texte de la page, puis choisissez **Commenter cette expression** à côté de la sélection ; le commentaire ne porte que sur cette phrase. Si la sélection couvre plusieurs paragraphes ou ne correspond au texte d’aucun paragraphe (cela peut arriver sur les lignes qui mêlent texte chinois et latin), le bouton devient **Commenter ce paragraphe** et le commentaire porte sur le paragraphe, et la zone de commentaire affiche son texte pour que vous y choisissiez la phrase.
- **Un tableau** : cliquez n’importe où dans le tableau ; le commentaire porte sur tout le tableau.
- **Un endroit d’une page** : cliquez sur une partie vide de la page ; le commentaire retient la page et l’endroit, ce qui convient à des remarques comme « cette page paraît vide ».

À savoir :

- Les commentaires portent sur les pages mises en page de la version que vous regardiez. Les numéros de page sont ceux de ces pages ; Word peut paginer légèrement autrement.
- Sur téléphone, toucher un paragraphe ou un tableau ouvre en bas un panneau pour le commentaire ; pour une phrase, sélectionnez-la dans le texte du paragraphe affiché dans le panneau.
- Les commentaires ne sont pas écrits dans le fichier et ne deviennent pas des commentaires de révision Word.

## Modifier sur téléphone

Sur téléphone, **Modifier** affiche les pages les unes sous les autres :

1. Sous chaque page se trouvent **Modifier la page N** (avec le nombre d’éléments modifiables) et **Référencer cette page**. **Modifier la page N** liste les paragraphes et les cellules que vous pouvez changer sur cette page ; choisissez-en un pour le modifier. Vous pouvez aussi toucher un paragraphe directement sur la page. Là où des paragraphes sont rapprochés, c’est le plus proche de votre doigt qui est choisi.
2. Un paragraphe se modifie dans un panneau qui s’ouvre depuis le bas de l’écran : la touche retour du clavier ajoute un saut de ligne dans le paragraphe, **Terminé** termine la modification, **Annuler cette modification** abandonne ce que vous y avez changé, et **Référencer ce paragraphe** le référence dans la conversation. Quand une modification ajoute une ligne, la page signale l’endroit par un numéro en attendant, et les pages sont remises en forme à l’enregistrement.
3. Sous chaque page, vous voyez ce qui y a changé. La barre d’enregistrement en bas de l’écran affiche « N modifications non enregistrées · Voir les modifications » ; touchez-la pour ouvrir **Modifications**, où vous pouvez annuler chaque modification ou enregistrer. La barre d’enregistrement propose aussi **Abandonner les modifications** et **Enregistrer une nouvelle version**.
4. Si vous touchez un élément qui ne peut pas être modifié ici, comme un en-tête ou un pied de page, la raison s’affiche, avec **Référencer cette page** (ou **Référencer ce paragraphe**) et **Télécharger le fichier**.
5. Après l’enregistrement, la barre d’enregistrement indique quelle version a été enregistrée ; touchez **Continuer la modification** pour poursuivre sur la nouvelle version.
