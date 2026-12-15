# Project setup and deployment integration

This document defines the contract between DeployHub and the existing automation repositories. The repositories stay independently versioned and are connected at runtime through Jenkins HTTP APIs, Git checkouts, SSH, and an authenticated progress callback.

## Runtime services and repository ownership

| Runtime service | Source of truth | Responsibility |
| --- | --- | --- |
| DeployHub UI/API | `deploy-hub` | Collect requests, persist progress, trigger Jenkins, show status and logs. |
| Setup Jenkins | Jenkins controller configuration | Run the `setup-trigger` pipeline for project/environment setup. |
| Ops automation | `deploy-hub/ops` | Ansible roles/playbooks, Setup Jenkins pipeline, Delivery seed pipeline, and Job DSL. |
| Ansible execution agent | Jenkins agent image/configuration | Runs Ansible with SSH access to target VMs. It is an execution environment, not a public API service. |
| Delivery Jenkins | Jenkins controller configuration | Own project folders and environment deployment jobs. |
| Pipeline shared library | `devops-psl` | Reusable build, quality, deploy, health-check, and notification stages. |
| Application repository | Each application repo | Application source, Dockerfile, `docker-compose.yml`, Jenkinsfile template entry point, and `.jenkins/project.yml`. |
| PostgreSQL | DeployHub deployment | Durable project, environment, deployment, and onboarding records. |

Setup Jenkins and Delivery Jenkins can initially be two controllers. DeployHub can use one controller for development by setting only `JENKINS_URL`; live deployments should set `SETUP_JENKINS_URL` and `DELIVERY_JENKINS_URL` separately.

## New project flow

1. The developer submits the repository, stack, deployment mode (`dockerized` or `flat`), environment, target VM, VM state, branch, stack-specific runtime settings, optional domain, and environment variables. The Variables step accepts KEY=value text for the app `.env` and, for Dockerized apps, Docker Compose `.docker.env`, separately for each environment. DeployHub derives the project user/group names and normalized environment name. Targets are entered from real inventory in onboarding; the old demo VM records are not offered.
2. DeployHub stores the request and triggers Setup Jenkins' `setup-trigger` job with `DEPLOYHUB_REQUEST_ID`, `PROJECT_NAME`, `STACK`, `REPOSITORY_URL`, and `REQUEST_JSON`.
3. Setup Jenkins checks out this repository. It commits the generated `Jenkinsfile` and `.jenkins/project.yml` to each selected application branch, checks out the branch with the Bitbucket Jenkins credential, and copies that source tree to the target through Ansible. Per-environment Ansible values are temporary JSON files; `server_state` is supplied by onboarding as `new` or `existing`.
4. For a new VM, pause after Ansible and have an operator register the VM as a Delivery Jenkins SSH agent using the SSH details already maintained in Jenkins/VM inventory. Use the selected VM's name as its default agent label; resume setup after it is online. Existing VM mode verifies that expected agent is already online.
5. Ansible creates the project user/group and `/var/www/html/{env}/{project-name}`, copies the authenticated application checkout there, supplies any entered `.env` and `.docker.env` from Jenkins Secret file credentials, then configures the selected deployment mode and Nginx. Dockerized mode uses Docker Compose; flat mode installs the stack runtime on the VM.
6. Setup Jenkins triggers the `deployhub-delivery-seed` job on Delivery Jenkins. That job runs `ops/jenkins/dsl/DeliveryJobs.groovy` to create the project folder and one Delivery Jenkins job per environment. Each job points at the application repo and that environment's branch; the app Jenkinsfile calls `commonPipeline` from `devops-psl`.
7. Setup Jenkins triggers the first Delivery Jenkins build. The shared library syncs the authenticated Jenkins checkout into the persistent project directory and deploys with Docker Compose or the stack's flat deployment steps. Setup Jenkins then runs `verify-http.yml` against the target's local Nginx vhost.
8. On successful verification, DeployHub registers the project. DNS and SSL are a separate approval-gated step; the request's domain is passed to setup automation but must not be publicly mapped before health verification.

For an existing project, the wizard selects that project and submits `operation: "add-environment"`. VM base provisioning and agent registration are skipped when already satisfied, while the environment directory, repo checkout, environment credentials, delivery job, deployment, and verification still run.

## Setup job parameters

The preview has two generated application files plus a separate Ansible values
payload. `.jenkins/project.yml` records the app, deployment mode, agent and
workspace mappings, and per-environment settings; Delivery Jenkins' `devops-psl`
shared library reads it. The generated `Jenkinsfile` calls that library and
defines the delivery stages. Setup Jenkins commits those two files to each
selected application branch. The Ansible values JSON is included separately in
the setup request, written to a temporary Jenkins workspace file, passed to
`ansible-playbook -e @...`, and deleted afterwards; it is not committed.

`REQUEST_JSON` is JSON encoded as one Jenkins string parameter. Example shape:

```json
{
  "requestId": "<DeployHub onboarding UUID>",
  "operation": "new-project",
  "project": {
    "name": "Payments API",
    "stack": "nodejs",
    "repoUrl": "https://bitbucket.example/scm/PAY/payments-api.git",
    "deployMode": "dockerized"
  },
  "environments": [
    {
      "name": "QA",
      "vmId": "vm-qa-02",
      "host": "10.20.1.12",
      "vmSetup": "existing",
      "agentLabel": "qa-runner-02",
      "branch": "develop",
      "domain": "payments-qa.example.com",
      "appEnvCredentialId": "deployhub-<request>-qa-app-env",
      "dockerEnvCredentialId": "deployhub-<request>-qa-docker-env",
      "ansibleVars": {
        "server_state": "existing",
        "project_type": "nodejs",
        "dockerize": "y",
        "username": "payments-api",
        "groupname": "payments-api",
        "repo": "https://bitbucket.example/scm/PAY/payments-api.git",
        "branch": "develop",
        "project_name": "payments-api",
        "ENV": "qa",
        "domain": "payments-qa.example.com",
        "WEB_PORT": 3000
      }
    }
  ]
}
```

The browser sends environment file contents only with the confirm request, never with preview. The API immediately creates temporary global Jenkins Secret file credentials with request-scoped IDs, removes raw values from the persisted onboarding payload, and sends only generated credential IDs in `REQUEST_JSON`. The IDs in the example are generated by DeployHub; developers do not need to create or enter them. Setup Jenkins binds each file as `DEPLOYHUB_APP_ENV_FILE` and `DEPLOYHUB_DOCKER_ENV_FILE`; Ansible copies supplied files to the selected VM with mode `0600`. The Setup pipeline removes the temporary credentials in its `post { always }` block. Never put secret values in `REQUEST_JSON`, Jenkins parameters, generated files committed to Git, or DeployHub's database.

The setup-trigger job should bind the selected environment's credential IDs around the Ansible invocation:

```groovy
def envFileBindings = []
if (target.appEnvCredentialId) {
  envFileBindings << file(credentialsId: target.appEnvCredentialId, variable: 'DEPLOYHUB_APP_ENV_FILE')
}
if (target.dockerEnvCredentialId) {
  envFileBindings << file(credentialsId: target.dockerEnvCredentialId, variable: 'DEPLOYHUB_DOCKER_ENV_FILE')
}
withCredentials(envFileBindings) {
  sh 'ansible-playbook -i remote-hosts project-setup.yml -e @request-vars.json'
}
```

Laravel requires application `.env` content. Dockerized Laravel and Java also require Docker Compose `.docker.env` content. Other stacks may use either file when their app expects it. Enter these values in DeployHub's Environment variables step; DeployHub creates the Jenkins **Secret file** credentials for this setup run.

`ansibleVars` contains non-secret setup inputs such as server state, branch, runtime mode, project user/group, application port, and stack-specific settings. Setup Jenkins writes it to a short-lived workspace file and passes that file to Ansible. Do not put secret values in `ansibleVars` or `REQUEST_JSON`.

The setup job can also read `DEPLOYHUB_REQUEST_ID`, `PROJECT_NAME`, `STACK`, `REPOSITORY_URL`, and `DEPLOYHUB_BASE_URL` as top-level parameters. `REQUEST_JSON` is authoritative for all per-environment settings.

## Progress callback contract

Set `DEPLOYHUB_PUBLIC_URL` to an API address routable from Setup Jenkins. Configure the same random `DEPLOYHUB_CALLBACK_TOKEN` in DeployHub and a Jenkins secret-text credential. After each stage, Setup Jenkins sends:

```http
POST <DEPLOYHUB_PUBLIC_URL>/api/onboard/<request-id>/events
Content-Type: application/json
X-DeployHub-Callback-Token: <secret from Jenkins credentials>
```

```json
{ "step": "agent", "status": "done", "message": "Agent is online" }
```

Allowed step names: `vm`, `agent`, `repo`, `pipeline`, `deploy`, `verify`. Allowed status values: `running`, `done`, `failed`. Send a failure message in `message`; DeployHub stores a shortened error and marks onboarding failed. Mark `verify` done only after the application health check succeeds. DNS/SSL is intentionally outside this completion signal.

## Container networking

In Docker Compose, DeployHub calls the Jenkins controllers by Compose service DNS name (for example `http://setup-jenkins:8080` and `http://delivery-jenkins:8080`); Jenkins calls DeployHub using the API service name (for example `http://api:4000`). Do not use `localhost` between containers. In an orchestrated environment, replace these names with internal service DNS. Only the UI/API entry point should be exposed publicly; Jenkins, PostgreSQL, and the Ansible agent remain on private networks.

## Current implementation status

- The Ansible playbook and role tree are now in `ops/ansible`. New targets run base provisioning; existing targets skip those base installation steps and still run common project setup. Local inventories and old variable files were not copied.
- `devops-psl` remains separate and has a Jenkinsfile template that calls `commonPipeline`. Its local `deployStrategy` checkout has also been updated to sync the authenticated Jenkins workspace to the persistent app directory while preserving `.env` and `.docker.env`; this change must be reviewed and published to the shared-library repository before Delivery Jenkins uses it. DeployHub's generated `.jenkins/project.yml` supplies the `app`, `agents`, `workspaces`, and `deploy` fields that the shared library reads.
- `ops/jenkins` now contains the setup-trigger pipeline, Delivery Jenkins seed pipeline, controller Job DSL, and per-project Job DSL. These scripts are source-controlled but still require one-time Jenkins bootstrap, plugins, credentials, and agent labels before live use.
- The API maps `php-laravel` to the Ansible `php` role. Generic `docker` has no matching application role and is rejected by the live setup pipeline; add a role before offering it for live onboarding.
- New projects persist their deployment mode. Dockerized mode runs the stack's Docker Ansible tasks; flat mode installs the selected runtime on the VM. Flat Node.js expects an `npm start` script, flat Java needs the Maven profile/subdirectory and a runnable JAR, flat Laravel uses the supplied `.env` and PHP-FPM, and flat WordPress is not yet supported.
- Dockerized onboarding checks each selected branch recursively for a `Dockerfile` and at the repository root for `docker-compose.yml`, `docker-compose.yaml`, `compose.yml`, or `compose.yaml` before confirmation. A `.docker.env` file only supplies Compose variables; it does not replace either Docker file. Choose Flat setup for a Node.js app that has no Docker configuration.
- Environment file contents are not stored in the database or sent as Jenkins build parameters. They travel from the browser to the API and into Setup Jenkins' Credentials store, so production deployments must use HTTPS for the DeployHub-to-Jenkins and browser-to-DeployHub connections.
- Each application repo needs the required Docker and environment-independent pipeline files. Environment-specific secret files are supplied during setup and must remain untracked.
- Real end-to-end setup has not been verified. The local mock workflow demonstrates the UI/API state flow but does not provision a VM or deploy an application. The new shared-library sync change removes the need for Bitbucket credentials on the VM, but it has not yet been pushed to or loaded by Delivery Jenkins.
