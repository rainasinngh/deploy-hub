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

1. The developer submits the repository, stack, environment, target VM, VM state, branch, stack-specific application port, optional domain, and Jenkins Secret file credential IDs for `.env` and `.docker.env`. DeployHub derives the project user/group names and normalized environment name. Targets are entered from real inventory in onboarding; the old demo VM records are not offered.
2. DeployHub stores the request and triggers Setup Jenkins' `setup-trigger` job with `DEPLOYHUB_REQUEST_ID`, `PROJECT_NAME`, `STACK`, `REPOSITORY_URL`, and `REQUEST_JSON`.
3. Setup Jenkins checks out this repository. It commits the generated `Jenkinsfile` and `.jenkins/project.yml` to each selected application branch, checks out the branch with the Bitbucket Jenkins credential, and copies that source tree to the target through Ansible. Per-environment Ansible values are temporary JSON files; `server_state` is supplied by onboarding as `new` or `existing`.
4. For a new VM, pause after Ansible and have an operator register the VM as a Delivery Jenkins SSH agent using the SSH details already maintained in Jenkins/VM inventory. Use the selected VM's name as its default agent label; resume setup after it is online. Existing VM mode verifies that expected agent is already online.
5. Ansible creates the project user/group and `/var/www/html/{env}/{project-name}`, copies the authenticated application checkout there, supplies `.env` and `.docker.env` from Jenkins Secret file credentials, and configures Docker/Nginx according to the SOP.
6. Setup Jenkins triggers the `deployhub-delivery-seed` job on Delivery Jenkins. That job runs `ops/jenkins/dsl/DeliveryJobs.groovy` to create the project folder and one Delivery Jenkins job per environment. Each job points at the application repo and that environment's branch; the app Jenkinsfile calls `commonPipeline` from `devops-psl`.
7. Setup Jenkins triggers the first Delivery Jenkins build. The shared library syncs the authenticated Jenkins checkout into the persistent project directory and deploys with Docker Compose. Setup Jenkins then runs `verify-http.yml` against the target's local Nginx vhost.
8. On successful verification, DeployHub registers the project. DNS and SSL are a separate approval-gated step; the request's domain is passed to setup automation but must not be publicly mapped before health verification.

For an existing project, the wizard selects that project and submits `operation: "add-environment"`. VM base provisioning and agent registration are skipped when already satisfied, while the environment directory, repo checkout, environment credentials, delivery job, deployment, and verification still run.

## Setup job parameters

`REQUEST_JSON` is JSON encoded as one Jenkins string parameter. Example shape:

```json
{
  "requestId": "<DeployHub onboarding UUID>",
  "operation": "new-project",
  "project": {
    "name": "Payments API",
    "stack": "nodejs",
    "repoUrl": "https://bitbucket.example/scm/PAY/payments-api.git"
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
      "appEnvCredentialId": "payments-qa-env-file",
      "dockerEnvCredentialId": "payments-qa-docker-env-file",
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

Credential IDs are references only. Setup Jenkins binds each Secret file credential as `DEPLOYHUB_APP_ENV_FILE` and `DEPLOYHUB_DOCKER_ENV_FILE` while running Ansible. Ansible copies those files to the selected VM with mode `0600`. Never put secret values in `REQUEST_JSON`, Jenkins parameters, generated files committed to Git, or DeployHub's database.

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

PHP / Laravel requires both credential IDs; Java requires the Docker environment credential. Create these as Jenkins **Secret file** credentials, one environment per file.

`ansibleVars` is the non-secret input contract for the current Docker based setup. DeployHub derives the project name, Unix username/group, environment name, and stack-to-role mapping, and collects environment-specific values such as server state, branch, application port, and domain. Setup Jenkins passes this object as Ansible extra vars, not by checking a values file into either repository. The Node.js and Java roles use `WEB_PORT`; PHP uses `PHP_PORT`. Application and Compose environment contents are separate Jenkins Secret file credentials, copied to the target by Ansible before container startup. Do not put secret values in `ansibleVars` or `REQUEST_JSON`.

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
- Each application repo needs the required Docker and environment-independent pipeline files. Environment-specific secret files are supplied during setup and must remain untracked.
- Real end-to-end setup has not been verified. The local mock workflow demonstrates the UI/API state flow but does not provision a VM or deploy an application. The new shared-library sync change removes the need for Bitbucket credentials on the VM, but it has not yet been pushed to or loaded by Delivery Jenkins.
