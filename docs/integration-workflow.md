# Project setup and deployment integration

This document defines the contract between DeployHub and the existing automation repositories. The repositories stay independently versioned and are connected at runtime through Jenkins HTTP APIs, Git checkouts, SSH, and an authenticated progress callback.

## Runtime services and repository ownership

| Runtime service | Source of truth | Responsibility |
| --- | --- | --- |
| DeployHub UI/API | `deploy-hub` | Collect requests, persist progress, trigger Jenkins, show status and logs. |
| Setup Jenkins | Jenkins controller configuration | Run the `setup-trigger` pipeline for project/environment setup. |
| Ops automation | `devops-ansible` (or its successor ops repo) | Ansible roles/playbooks and Jenkins Job DSL used by setup-trigger. |
| Ansible execution agent | Jenkins agent image/configuration | Runs Ansible with SSH access to target VMs. It is an execution environment, not a public API service. |
| Delivery Jenkins | Jenkins controller configuration | Own project folders and environment deployment jobs. |
| Pipeline shared library | `devops-psl` | Reusable build, quality, deploy, health-check, and notification stages. |
| Application repository | Each application repo | Application source, Dockerfile, `docker-compose.yml`, Jenkinsfile template entry point, and `.jenkins/project.yml`. |
| PostgreSQL | DeployHub deployment | Durable project, environment, deployment, and onboarding records. |

Setup Jenkins and Delivery Jenkins can initially be two controllers. DeployHub can use one controller for development by setting only `JENKINS_URL`; live deployments should set `SETUP_JENKINS_URL` and `DELIVERY_JENKINS_URL` separately.

## New project flow

1. The developer submits the repository, stack, environment, target VM, VM state, branch, MySQL version, optional domain, and Jenkins credential ID for environment values. DeployHub derives the project user/group names and normalized environment name.
2. DeployHub stores the request and triggers Setup Jenkins' `setup-trigger` job with `DEPLOYHUB_REQUEST_ID`, `PROJECT_NAME`, `STACK`, `REPOSITORY_URL`, and `REQUEST_JSON`.
3. Setup Jenkins checks out the ops repository. For each environment, it writes the request's `ansibleVars` to a temporary JSON file in its workspace and runs `ansible-playbook ... -e @<that-file>`. The Ansible playbook must not load a project `var.yml`; `server_state` is supplied by onboarding as `new` or `existing`.
4. For a new VM, pause after Ansible and have an operator register the VM as a Delivery Jenkins SSH agent using the SSH details already maintained in Jenkins/VM inventory. Use the selected VM's name as its default agent label; resume setup after it is online. Existing VM mode verifies that expected agent is already online.
5. The setup pipeline clones the application repo into `/var/www/html/{env}/{project-name}`, provisions its project user/group and directories, supplies `.env` and `.docker.env` from Jenkins credentials, and configures Docker/Nginx according to the SOP.
6. The pipeline uses the Job DSL from the ops repo to create the project folder and one Delivery Jenkins job per environment. Each job points at the application repo and that environment's branch; the app Jenkinsfile calls `commonPipeline` from `devops-psl`.
7. Setup Jenkins triggers the first Delivery Jenkins build. The shared library deploys with Docker Compose and verifies container health and the local endpoint.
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
      "secretsCredentialId": "payments-qa-env",
      "mysqlVersion": "8.0",
      "ansibleVars": {
        "server_state": "existing",
        "project_type": "nodejs",
        "dockerize": "y",
        "mysql_version": "8.0",
        "username": "payments-api",
        "groupname": "payments-api",
        "repo": "https://bitbucket.example/scm/PAY/payments-api.git",
        "branch": "develop",
        "project_name": "payments-api",
        "ENV": "qa",
        "domain": "payments-qa.example.com"
      }
    }
  ]
}
```

The credential ID is a reference only. Jenkins retrieves secret values from its credentials store and writes them on the target host with restrictive permissions. Never put secret values in `REQUEST_JSON`, Jenkins parameters, generated files committed to Git, or DeployHub's database.

`ansibleVars` is the complete non-secret input contract for the current Ansible playbook. DeployHub derives values that should be consistent (project name, Unix username/group, environment name, stack-to-role mapping) and collects environment-specific values such as server state, branch, MySQL version, and domain. Setup Jenkins passes this object as Ansible extra vars, not by checking a values file into either repository. Keep database passwords and application environment contents in Jenkins credentials. If the Ansible role needs secret database inputs such as `db_user`, `db_pass`, or `db_name`, Setup Jenkins must resolve those from a Jenkins credential and pass them through a protected temporary vars file (`0600`, removed in `finally`) or an equivalent secret mechanism; do not add them to `ansibleVars` or `REQUEST_JSON`.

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

## Current repo alignment work

- `devops-ansible` now runs the complete project role for both `new` and `existing` targets; only new targets run base VM provisioning. This also removes the broken reference to absent `nginx-conf` task files.
- `devops-psl` now has a Jenkinsfile entry template that calls `commonPipeline`. DeployHub's generated `.jenkins/project.yml` supplies the `app`, `agents`, `workspaces`, and `deploy` fields that the shared library reads.
- The setup-trigger pipeline and Job DSL still need to be added in the ops repo and installed on their Jenkins controllers. They must create jobs in Delivery Jenkins, wait for the manual agent-registration step on new VMs, and issue the callback events defined above.
- The current Ansible playbook accepts `nodejs`, `php`, `java`, `react`, and `wordpress`, while DeployHub offers `php-laravel`, `nodejs`, `java`, `wordpress`, and generic `docker`. The setup pipeline must map `php-laravel` to the `php` role; generic `docker` needs a dedicated Ansible role or an application stack selection before it can provision correctly.
- Each application repo needs the required Docker and environment-independent pipeline files. Environment-specific secret files are supplied during setup and must remain untracked.
