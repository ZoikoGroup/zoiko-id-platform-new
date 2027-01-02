# Your two files go here

1. In the Zoiko iD console: Identity Providers, Applications, New application. Create the app.
2. Download the **connection file** and, for a server app, the **private key**.
3. Put them in this folder, with these names:
   - `zoiko-id-connection.json`
   - `private-key.pem` (rename it if your browser added a number, such as `private-key (1).pem`)
4. From `sdks/sign-in-node`, run `node examples/quickstart/app.js`.

Nothing else to type. The connection file names its key file, and the kit looks for it next to it.
The `.gitignore` here keeps both files out of git. Never share the private key.
