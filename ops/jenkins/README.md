# Jenkins automation

These files define the source-controlled jobs for one Jenkins controller. A
single Job DSL seed job bootstraps `setup-trigger` and
`deployhub-delivery-seed`; both pipelines then run on that controller.

## Jobs in this directory

| File | Runs on | Purpose |
| --- | --- | --- |
| `dsl/SetupTriggerJob.groovy` | Jenkins seed | Creates both bootstrap Pipeline jobs from this repository. |
| `setup-trigger.Jenkinsfile` | Jenkins | Publishes app pipeline config, runs Ansible, waits for agents, creates jobs, deploys, and verifies HTTP. |
| `dsl/DeliverySeedJob.groovy` | Optional separate seed | Can create `deployhub-delivery-seed` independently. |
| `delivery-seed.Jenkinsfile` | Jenkins | Runs Job DSL with the DeployHub request. |
| `dsl/DeliveryJobs.groovy` | Jenkins delivery seed | Creates one folder and one Jenkins pipeline job per requested environment. |

## Required Jenkins setup

Install these plugins on the indicated controllers:

- Jenkins: Pipeline, Git, Job DSL, Credentials Binding, Plain Credentials, Folders, and Pipeline: Job (usually installed with the Pipeline bundle).
- Jenkins' `deployhub-ansible` node: Ansible CLI, Python, Git, SSH client, and curl.
- Target VM agents: the deployment tools required by `devops-psl`, including Docker Compose and `sudo` access for the deploy user.

Configure these Jenkins credentials:

| Credential ID | Type | Controller | Used for |
| --- | --- | --- | --- |
| `deployhub-repo` (or chosen ID) | Username with password or SSH key | Jenkins | Checkout this public DeployHub repo from the seed-created jobs; no credential is needed while it remains public. |
| Same ID as `BITBUCKET_JENKINS_CREDENTIAL_ID` | Username with password | Jenkins | Read application repositories; Setup Jenkins also pushes generated pipeline files to their selected branches. The account needs repository write access. |
| `deployhub-callback-token` | Secret text | Jenkins | Must match `DEPLOYHUB_CALLBACK_TOKEN` in the API environment. |
| Each VM's agent label | SSH Username with private key | Jenkins | The credential ID must exactly match the VM's Jenkins agent label. For example, label `deploy-hub-node-1` requires an SSH credential with ID `deploy-hub-node-1`. |
| Per environment variable files | Created by DeployHub | Jenkins | Onboarding creates request-scoped `.env` and `.docker.env` Secret file credentials. DeployHub deletes them when the setup build completes or fails. |

The Setup pipeline uses the VM's agent label to find both its Jenkins node and
the matching SSH credential. Jenkins must already know each target's SSH host
key; host key checking is not disabled by these scripts.

Configure the `devops-psl` shared library globally on this Jenkins controller
under the library name `devops-psl`. Add the shared-library repository credential
there if that repository is private.

## Bootstrap the controller jobs

Create a Job DSL seed job on the Jenkins controller. Configure its Git
SCM to check out `https://github.com/rainasinngh/deploy-hub.git` on `*/main`
with no repository credential, then add one **Process Job DSLs** build step for
`ops/jenkins/dsl/SetupTriggerJob.groovy`. That file creates both
`setup-trigger` and `deployhub-delivery-seed`. It defaults to the public
DeployHub repository and `*/main`, so the Job DSL UI does not need an
Additional Parameters field. Run the seed job and confirm both jobs appear
before onboarding. `DeliverySeedJob.groovy` can still be used as a separate
seed script if you prefer to manage that job independently.

Before onboarding, Setup Jenkins must have an online node with the exact label
`deployhub-ansible`. The setup pipeline executes Ansible, Git, Python, and SSH
there. DeployHub checks this label before creating an onboarding request and
shows an actionable error when it is missing or offline. The built-in node is
not selected automatically; only use it for this workload after installing
those tools and explicitly assigning the label.

For a private DeployHub fork, configure a repository credential and provide
`DEPLOYHUB_REPO_URL`, `DEPLOYHUB_REPO_CREDENTIAL_ID`, and
`DEPLOYHUB_REPO_BRANCH` as Job DSL additional parameters if the installed
plugin exposes that option, or change the defaults in both DSL files.

Set the DeployHub API environment values so the API can trigger Setup Jenkins
and the setup node can reach DeployHub's callback URL. For host-run Jenkins,
the Compose API can use `JENKINS_URL=http://host.docker.internal:8080`.
The Setup pipeline uses Jenkins' built-in downstream build and agent steps on
the same controller, so it needs no separate Delivery controller credential.
`DEPLOYHUB_PUBLIC_URL` must be reachable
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
   agent in Jenkins. It then waits until the selected agent label is
   online.
5. Setup Jenkins invokes the delivery seed job. Job DSL creates the folder and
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
The DeployHub Jenkins account needs permission to create and delete these
credentials. DeployHub removes them after a successful or failed setup and
logs a cleanup warning if Jenkins refuses deletion. Use HTTPS for credential
creation outside a trusted local development network.

The application stack `docker` is intentionally rejected by the live setup
pipeline because this Ansible tree has no generic Docker role. Flat WordPress
is also rejected until its database provisioning inputs and tasks are aligned.
Choose Dockerized WordPress or add and review those roles first. Flat Node.js
expects an `npm start` script; flat Java expects a Maven-built runnable JAR.
