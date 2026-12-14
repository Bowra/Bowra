# Connect a team messaging channel

Feishu and Slack are shared channel integrations, subject to Team setup and current access. WeCom requires the Business extension; enterprise OIDC is also a separate Business capability. A channel appearing in this guide does not enable it in an unconfigured deployment.

Owners and administrators start from **Team settings → Messaging channels** and open a channel’s setup page. Follow the instructions shown for the current deployment. Configure an address external services can reach when the channel requires a callback. [Configure public access addresses](public-entries.en-US.md)

**Connected** lists channels that are enabled and running. Under **Available to connect**, start or continue setup or check an enabled channel that needs attention. **Coming soon** lists channels whose setup is not yet available.

- **Feishu.** Save the app credentials and choose the supported event connection method. Follow the Feishu developer console setup and verify the connection before inviting members to use the bot. The bot can link a member by their verified email when they first message it.
- **Slack.** Configure the Slack app, register the team bot callback and install the bot in the intended Slack workspace. Test a direct message or mention Bowra in a thread as allowed by your setup. If you also enable personal Slack MCP, follow the separate member authorization instructions.
- **Microsoft Teams.** Follow the Azure Bot setup, register the full external HTTPS messaging endpoint including the deployment prefix, and publish the app for personal chats in your tenant.

On the Slack and Teams pages, a save bar appears at the bottom once you change something; select **Save** to apply. Leaving the page with unsaved changes asks first. A saved secret is never shown again: the field says **Saved**, and you select **Replace** to enter a new one, or **Keep Saved Value** to change your mind. If enabling still needs a field, selecting **Save** says so under that field.

After setup, test from an eligible member account and check the setup or error status for the specific channel. The integration routes to a Bowra Team and uses the member’s available access.

For data questions, check that your linked account can access the intended Datarc workspace. In a Feishu direct chat, Bowra updates the task card when it needs input, if Feishu allows the update. Use the buttons or dropdown for a supported single choice. Your selection continues the original task if you still have access to its Space. The task card confirms your selection, then shows the result when it is ready. When the card offers **Write your own answer on the web**, use it to open the original conversation and enter your own answer. For questions that require the web, choose **Answer on the web**. Approvals also link to the original conversation. In groups, the prompt is visible only to the person who asked.

Read the completed answer on the original Feishu task card when it can display the whole answer. If the card cannot be updated, look for a new reply. A text answer that is too long for a card arrives in one or more text messages.

Feishu result cards can show a short conclusion or topic in the answer's language. When no title is available, the card opens with the answer.

If the original conversation's Team is out of credits, the question stays open. Ask a Team administrator to replenish credits, then answer the same card again.

After you delete a Slack conversation in Bowra, the next message to the bot in the same Slack thread starts a new Bowra conversation.

When a task delivers a file such as PDF, Word, Excel, PowerPoint, or CSV, the bot replies with the attachment in the original Feishu chat. This also applies to group chats where the Team has enabled public answers. If the file exceeds 30 MB or Feishu delivery fails, use the **Download in Bowra** button when available. If the card has no button, open the original Bowra conversation and download the named file from **Results**. For native delivery, grant the Feishu app permission to upload files (`im:resource` or `im:resource:upload`) and publish the updated app.

## Feishu sign-in

In **Team settings → Messaging channels → Feishu → Feishu sign-in**, copy the published Team HTTPS entry and register the full OAuth redirect URL under **Security Settings → Redirect URLs** in the same Feishu bot app. Account linking, card sign-in, and Web sign-in share that URL. Then turn on **Allow Feishu sign-in**. The app must be enabled and verified, and users must be in its application and directory visibility ranges. The directory email permissions listed under **Verify setup** also cover first-time sign-in.

Existing Team members choose **Sign in with Feishu** on the Team’s sign-in page. If you are joining the Team, open your invitation link and follow its sign-in instructions. In the Feishu client, Bowra attempts sign-in once automatically. Existing links sign in directly. For first-time sign-in, Bowra checks the enterprise email, then the other directory email, for an active member of this Team with a verified matching email. If found, Bowra links the account and signs the member in. If the email cannot be read or matched, check the directory permissions and the member’s email and Team access, or use the bot to link the account manually. Turning off the switch stops new and in-progress Web sign-ins.

## Set up Feishu

For account linking and sign-in from result buttons, use a Team HTTPS entry reachable from Feishu on desktop and mobile. In the developer console for the bot app, open **Security Settings** and register the **Feishu OAuth redirect URL** shown under **Verify setup → Feishu OAuth authorization** in Bowra. The single URL also covers Web sign-in when enabled. It ends in `/api/v1/integrations/feishu/binding/oauth` and includes any deployment prefix, such as `/bowhead`. Publish the updated app to the intended members.

Open **Connection** and enter the App ID and App Secret under **Application credentials**. Choose Webhook or long connection under **Receive events** and review **Group chat behavior**. Select **Save configuration** below the form to continue to **Verify setup**.

- **Webhook** requires a Team HTTPS address reachable by Feishu. In the Feishu developer console, open **Events & Callbacks → Encryption Strategy** and copy **Encrypt Key**, then **Verification Token**, into the matching Bowra fields. After saving, return to **Events & Callbacks** in Feishu. In **Event Configuration** and **Callback Configuration**, choose to send to the developer’s server. Copy each URL from **Verify setup** into **Request URL** on the matching tab.
- **Long connection** requires outbound access from Bowra to Feishu. In the console, choose long connection for both subscriptions and skip the **Request URL** fields. Bowra replaces the Feishu connection when you change its credentials. Web requests, live responses, and scheduled tasks continue running. Switching to Webhook or disabling the integration closes the previous long connection.

In **Verify setup → Receive events**, copy each identifier into its matching Feishu section. Add **Receive messages v2.0** under **Event Configuration** and **Card postback interaction (new)** under **Callback Configuration**. The **API permissions** block lists the app-identity scopes to look up in **Permissions & Scopes**, including those for group mentions, streaming cards, file delivery, and automatic email binding.

If you used a previous Feishu setup, review the application under **Connection** and check both subscriptions. Members may need to bind again.

Enable the bot and grant the app permission to read user email fields in the Feishu directory. Include the intended members in the app’s directory visibility scope, then publish the app. Test the application credentials, enable the connection, then send a private message and test a card action. Under **Member bindings**, find existing bindings for the current Feishu app by Bowra display name or account email. A binding is marked **Invalid** if the account no longer has access. You can unlink a linked or invalid account to remove all its associations for this Feishu app. If the associations changed since you opened the list, refresh it before confirming.

Message the bot to get started. The bot checks your Feishu enterprise email first, then your other directory email if needed. It tries to link the first active account in this Team whose verified email matches and processes your first message if automatic linking succeeds. If an existing binding blocks that account, confirm the link manually. If automatic linking is unavailable, the private card lists any addresses checked. It uses the same Feishu conversation for later questions in the same Space. The progress card shows the current step or a short update. You can answer supported clarification prompts in Feishu and view the full run in Bowra. If automatic linking is unavailable or a Team administrator has unlinked the account, open the binding card, sign in to Bowra, and authorize with the same Feishu account. Send your question again after completing manual linking. If the authorization redirect is unavailable on your network, select **Confirm in the bot**, send the displayed command to the bot in a private chat, then check the result. In a group, mention the bot. A Team administrator controls whether the bot can answer publicly.

If you delete the current Feishu conversation in Bowra, your next message to the bot starts a new conversation.

Send `/clear` to delete your current Bowra conversation. The bot confirms the current Space. Your next ordinary message starts a new conversation in that Space. If a task is running, wait for it to finish before sending `/clear` again. In Feishu groups that allow the bot to answer, mention it with the command. The bot sends the confirmation privately.

Feishu uses the Space you selected in that chat. Otherwise it opens your last saved Bowra web Space if you can still access it in this Team, or the first available Space in your Team’s list. You can send `/space` to switch. The bot confirms the name of the Space you switched to.

After you first link your account, the bot tells you which Space it will use before it starts processing your first question.

Feishu uses your current data workspace selection for the conversation. If you have not selected one, lack access, or the data service is unavailable, the task still appears in Bowra and the Feishu card explains the applicable issue. Other work can continue.

Completed analysis can show tables and charts directly in the Feishu answer card. Tap a chart to inspect it. A large table labels the rows and columns shown. Select **View full report** when the answer contains a report, or **Open conversation** to see the original conversation and its results. From the Feishu desktop or mobile app, the account that asked the question can open the page in Feishu without signing in to Bowra again if its account is linked and it still has access.

If Bowra says its sign-in service is temporarily unavailable, wait briefly and click the card button again. If the account link was removed, link your account in the bot and ask again to get a new card.

## Using Teams personal chat

1. Send the bot a message. If prompted, sign in to Teams. Open **Connect Teams**, sign in to Bowra with your matching work account, and confirm. The link lasts ten minutes. Members previously matched by email confirm once after the upgrade. Return to Teams and send your question.
2. Select the Space for your question. Send `/space` to change it, then send your next question. Each Space keeps its own conversation. If a result is waiting in your previous Space, switch back to receive it.
3. When a question card offers **Submit and continue**, select the choices or enter the requested text, then submit. The answer continues the original task. If you already answered on the web, that answer stands. Cards that direct you to Bowra Web can be completed in the original conversation there.
