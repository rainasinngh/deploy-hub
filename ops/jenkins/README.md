# Jenkins automation

These files define the controllers' source-controlled jobs. The Job DSL is
intended to run from one temporary/admin seed job on each controller; after
bootstrap, Setup Jenkins runs `setup-trigger` and Delivery Jenkins runs
`deployhub-delivery-seed`.

## Jobs in this directory

| File | Runs on | Purpose |
| --- | --- | --- |
| `dsl/SetupTriggerJob.groovy` | Setup Jenkins seed | Creates the `setup-trigger` Pipeline job from this repository. |
| `setup-trigger.Jenkinsfile` | Setup Jenkins | Publishes app pipeline config, runs Ansible, waits for agents, creates Delivery jobs, deploys, and verifies HTTP. |
| `dsl/DeliverySeedJob.groovy` | Delivery Jenkins seed | Creates the `deployhub-delivery-seed` Pipeline job from this repository. |
| `delivery-seed.Jenkinsfile` | Delivery Jenkins | Runs Job DSL with the DeployHub request. |
| `dsl/DeliveryJobs.groovy` | Delivery Jenkins seed | Creates one folder and one Jenkins pipeline job per requested environment. |

## Required Jenkins setup

Install these plugins on the indicated controllers:

- Both: Pipeline, Git, Job DSL, Credentials Binding, HTTP Request, Plain Credentials.
- Delivery Jenkins: Folders and Pipeline: Job (usually installed with the Pipeline bundle).
- Setup Jenkins' `deployhub-ansible` agent: Ansible CLI, Python, Git, and SSH client.
- Delivery VM agents: the deployment tools required by `devops-psl`, including Docker Compose and `sudo` access for the deploy user.

Configure these Jenkins credentials:

| Credential ID | Type | Controller | Used for |
| --- | --- | --- | --- |
| `deployhub-repo` (or chosen ID) | Username with password or SSH key | Both | Checkout this DeployHub repository from the seed-created jobs. Pass the chosen ID to the seed DSL as `DEPLOYHUB_REPO_CREDENTIAL_ID`. |
| Same ID as `BITBUCKET_JENKINS_CREDENTIAL_ID` | Username with password | Both | Read application repositories; Setup Jenkins also pushes the generated pipeline files to their selected branches. The account needs repository write access for that step. |
| `deployhub-callback-token` | Secret text | Setup Jenkins | Must match `DEPLOYHUB_CALLBACK_TOKEN` in the API environment. |
| `deployhub-setup-controller` | Username with password (password is a Jenkins API token) | Setup Jenkins | User with permission to delete the temporary environment file credentials after setup. |
| `deployhub-delivery-controller` | Username with password | Setup Jenkins | Delivery Jenkins API access for agent checks, seed job, and build triggers. |
| `deployhub-vm-credential-map` | Secret file containing JSON | Setup Jenkins | Maps DeployHub VM IDs to Jenkins SSH credential IDs. Each mapped credential must be an SSH Username with private key. |
| Per environment variable files | Created by DeployHub | Setup Jenkins | Onboarding creates request-scoped `.env` and `.docker.env` Secret file credentials and the Setup pipeline deletes them in its `post` cleanup. |

The VM map file contains credential **IDs**, never private key contents. Its
shape is:

```json
{
  "<DeployHub VM id>": "<Jenkins SSH credential id>"
}
```

The ID is the VM record ID sent in `REQUEST_JSON`. The Setup pipeline uses that
mapping to authenticate Ansible to the VM. Jenkins must already know each
target's SSH host key; host key checking is not disabled by these scripts.

Configure the `devops-psl` shared library globally on Delivery Jenkins under
the library name `devops-psl`. Add the shared-library repository credential
there if that repository is private.

## Bootstrap the controller jobs

Create a Job DSL seed job on the single Jenkins controller. Configure its Git
SCM to check out `https://github.com/rainasinngh/deploy-hub.git` on `*/main`
with no repository credential, then add **Process Job DSLs** build steps for
`ops/jenkins/dsl/SetupTriggerJob.groovy` and
`ops/jenkins/dsl/DeliverySeedJob.groovy`. Both DSL files default to that public
DeployHub repository and `*/main`, so the Job DSL UI does not need an
Additional Parameters field. The DSL creates `setup-trigger` and
`deployhub-delivery-seed`. Run the seed job and confirm both generated jobs
appear before onboarding.

For a private DeployHub fork, configure a repository credential and provide
`DEPLOYHUB_REPO_URL`, `DEPLOYHUB_REPO_CREDENTIAL_ID`, and
`DEPLOYHUB_REPO_BRANCH` as Job DSL additional parameters if the installed
plugin exposes that option, or change the defaults in both DSL files.

Set the DeployHub API environment values so the API can trigger Setup Jenkins
and so Setup Jenkins can reach both the API and Delivery Jenkins. For one
host-run Jenkins used as both controllers, the Compose API can use
`JENKINS_URL=http://host.docker.internal:8080`, while Setup Jenkins should have
the global environment variable `DEPLOYHUB_DELIVERY_JENKINS_URL=http://localhost:8080`.
The pipeline URL override is needed because the API container and Jenkins host
resolve the same machine differently. `DEPLOYHUB_PUBLIC_URL` must be reachable
from the Setup pipeline agent; `http://localhost:5173` works only when that
agent runs on the same host. If Jenkins runs in Docker, use a hostname reachable
from that container (for example `host.docker.internal`); `localhost` inside a
container points back to that container.

## Runtime flow

1. DeployHub sends the onboarding JSON to `setup-trigger`.
2. Setup Jenkins checks out each selected application branch with the Bitbucket
   Jenkins credential, writes `.jenkins/project.yml` and `Jenkinsfile`, and
   commits those generated files back to that branch.
3. Ansible copies that authenticated checkout to the target VM and installs
   any supplied environment files. Dockerized mode uses Docker Compose; flat
   mode installs the stack runtime on the VM. Both paths configure Nginx.
4. For a new VM, Setup Jenkins pauses for the operator to register its SSH
   agent in Delivery Jenkins. It then waits until the selected agent label is
   online.
5. Setup Jenkins invokes the Delivery seed job. Job DSL creates the folder and
   per-environment jobs, which check out the application repository using the
   Bitbucket credential ID.
6. Setup Jenkins triggers each delivery job, waits for success, and uses
   Ansible's `verify-http.yml` to request the target Nginx virtual host with
   the correct `Host` header. Only after HTTP 200 does it report `verify: done`
   to DeployHub.

## Shared library change required before Delivery Jenkins uses the new flow

The local `devops-psl/vars/deployStrategy.groovy` has been changed to sync the
authenticated Jenkins checkout into the persistent app directory instead of
running `git fetch` on the VM, and to dispatch Dockerized versus flat deploys.
Review and publish that shared-library change before Delivery Jenkins uses the
new flow. It requires `rsync` and `sudo` on the VM agent; the Ansible common
dependencies now install `rsync`. The sync preserves `.env` and `.docker.env`
and intentionally does not delete other files in the persistent app directory.

Developers enter app `.env` and Docker Compose `.docker.env` values in the
onboarding wizard. DeployHub creates temporary global Jenkins Secret file
credentials while handling the confirm request, and Setup Jenkins binds those
files while Ansible installs them on the VM with owner-only permissions. The
raw values are excluded from the saved onboarding record and Jenkins build
parameters; only generated credential IDs are passed to the setup pipeline.
The DeployHub Jenkins account therefore needs permission to create credentials,
and `deployhub-setup-controller` must be an API token for a Setup Jenkins account
allowed to delete those credentials in the pipeline's `post` cleanup. Use HTTPS
for credential creation outside a trusted local development network.

The application stack `docker` is intentionally rejected by the live setup
pipeline because this Ansible tree has no generic Docker role. Flat WordPress
is also rejected until its database provisioning inputs and tasks are aligned.
Choose Dockerized WordPress or add and review those roles first. Flat Node.js
expects an `npm start` script; flat Java expects a Maven-built runnable JAR.
