# DeployHub operations automation

This directory is the versioned home for automation that provisions application
VMs and configures Delivery Jenkins. DeployHub's API remains the request entry
point; Jenkins runs these scripts on an Ansible-capable agent.

```text
ops/
├── ansible/      VM and application setup playbook and roles
└── jenkins/      Setup pipeline, Delivery seed pipeline, and Job DSL
```

## Current status

- `ansible/project-setup.yml` and its roles were imported from the local
  `devops-ansible` checkout. The playbook accepts request data as Ansible extra
  vars and has `new` and `existing` server paths.
- `jenkins/` contains the Setup Jenkins pipeline, Delivery Jenkins seed
  pipeline, and Job DSL for controller bootstrap and per-environment jobs.
  They still need to be bootstrapped on both controllers with the credentials
  and plugins described in `jenkins/README.md`.
- `devops-psl` remains a separate shared library. Generated application
  Jenkinsfiles call its `commonPipeline` entry point.

## Inputs and sensitive files

The onboarding request is the source of project and environment values. Setup
Jenkins should write each environment's non-secret `ansibleVars` to a temporary
workspace file and invoke the playbook with `-e @<file>`. Do not add project
`var.yml` files, inventories containing real hosts, credentials, or generated
request JSON to Git.

Application environment variables are entered in the DeployHub onboarding
wizard for each environment. DeployHub creates temporary Jenkins Secret file
credentials for the `.env` and `.docker.env` values during setup; the raw values
are not stored in the DeployHub database or passed as Jenkins build parameters.
VM SSH access belongs in Jenkins credentials and the VM inventory maintained
there. The local inventories and old variable files from the original checkout
were deliberately not copied.

See [the Jenkins setup guide](jenkins/README.md) and [the integration
workflow](../docs/integration-workflow.md) for bootstrap steps, request payload,
credential references, callback contract, and remaining handoffs.
