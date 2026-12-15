# Container logs and request troubleshooting

Run these commands from the DeployHub repository directory.

```bash
# Follow API errors and all API requests
docker compose logs -f --tail=200 api

# Follow the web proxy, API, and database together
docker compose logs -f --tail=200 web api postgres

# Find one failed request using its request ID from the browser error
docker compose logs --since=30m api | grep 'REQUEST_ID_HERE'
```

API request logs include an ISO timestamp, request ID, method, path, response
status, duration, and response size. Failed requests also produce a structured
JSON `warn` or `error` record with the failure message; server errors include a
stack trace. The API returns the same request ID in the `x-request-id` header
and in its error response so a browser error can be matched to container logs.

Request bodies are deliberately not logged. Onboarding bodies contain
environment variables and credentials, so logging them would expose secrets.

Jenkins and Ansible failures are logged in the Setup Jenkins build's Console
Output. If Jenkins is running through this Compose project, use:

```bash
docker compose logs -f --tail=200 setup-jenkins delivery-jenkins
```

Those services are under the `jenkins` Compose profile. If Jenkins is running
on the host or in a separate project, read the matching Jenkins job's Console
Output or that Jenkins container's logs instead.
