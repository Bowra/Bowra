# Connect a team messaging channel

Owners and administrators start from **Team settings → Messaging channels** and open a channel’s setup page. Follow the instructions shown for the current deployment. Configure an address external services can reach when the channel requires a callback. [Configure public access addresses](public-entries.en-US.md)

**Connected** lists channels that are enabled and running. Under **Available to connect**, start or continue setup or check an enabled channel that needs attention. **Coming soon** lists channels whose setup is not yet available.

- **Feishu.** Save the app credentials and choose the supported event connection method. Follow the Feishu developer console setup and verify the connection before inviting members to use the bot. The bot can link a member by their verified email when they first message it.
- **Slack.** Configure the Slack app, register the team bot callback and install the bot in the intended Slack workspace. Test a direct message or mention Bowhead in a thread as allowed by your setup. If you also enable personal Slack MCP, follow the separate member authorization instructions.
- **Microsoft Teams.** Follow the Azure Bot setup, register the full external HTTPS messaging endpoint including the deployment prefix, and publish the app for personal chats in your tenant.

On the Slack and Teams pages, a save bar appears at the bottom once you change something; select **Save** to apply. Leaving the page with unsaved changes asks first. A saved secret is never shown again: the field says **Saved**, and you select **Replace** to enter a new one, or **Keep Saved Value** to change your mind. If enabling still needs a field, selecting **Save** says so under that field.

After setup, test from an eligible member account and check the setup or error status for the specific channel. The integration routes to a Bowhead Team and uses the member’s available access.

For data questions, check that your linked account can access the intended Datarc workspace. If a clarification directs you to Bowhead Web, open the original conversation there to continue.

## Set up Feishu

Open **Connection** and enter the App ID and App Secret under **Application credentials**. Choose Webhook or long connection under **Receive events** and review **Group chat behavior**. Select **Save configuration** below the form to continue to **Verify setup**.

- **Webhook** requires a Team HTTPS address reachable by Feishu. Copy the message and card URLs from **Verify setup** into the Feishu developer console and configure both subscriptions.
- **Long connection** requires outbound access from Bowhead to Feishu. In the console, choose long connection for both subscriptions. Bowhead replaces the Feishu connection when you change its credentials. Web requests, live responses, and scheduled tasks continue running. Switching to Webhook or disabling the integration closes the previous long connection.

If you used a previous Feishu setup, review the application under **Connection** and configure the current subscription addresses. Members may need to bind again.

Enable the bot and grant the app permission to read user email fields in the Feishu directory. Include the intended members in the app’s directory visibility scope, then publish the app. Test the application credentials, enable the connection, then send a private message and test a card action. In **Member bindings**, you can unlink a member who needs to authorize again.

Message the bot to get started. If the Feishu directory email matches a verified email on an active Bowhead account in this Team, the bot links the account automatically and processes your first message. It uses the same Feishu conversation for later questions in the same Space. You can follow progress in the card and answer supported clarification prompts in Feishu. If automatic linking is unavailable or a Team administrator has unlinked the account, open the binding card, sign in to Bowhead, and authorize with the same Feishu account. If the authorization redirect is unavailable on your network, select **Confirm in the bot**, send the displayed command to the bot in a private chat, then check the result. Use **Member authorization redirect URL** in the developer console if you offer Feishu authorization. In a group, mention the bot. A Team administrator controls whether the bot can answer publicly.

Feishu uses your current data workspace selection for the conversation. If you have not selected one, lack access, or the data service is unavailable, the task still appears in Bowhead and the Feishu card explains the applicable issue. Other work can continue.

## Using Teams personal chat

1. Send the bot a message. If prompted, sign in to Teams. Open **Connect Teams**, sign in to Bowhead with your matching work account, and confirm. The link lasts ten minutes. Members previously matched by email confirm once after the upgrade. Return to Teams and send your question.
2. Select the Space for your question. Send `/space` to change it, then send your next question. Each Space keeps its own conversation. If a result is waiting in your previous Space, switch back to receive it.
3. When a question card offers **Submit and continue**, select the choices or enter the requested text, then submit. The answer continues the original task. If you already answered on the web, that answer stands. Cards that direct you to Bowhead Web can be completed in the original conversation there.
