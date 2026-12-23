// Configure the SCM source and credentials used by the Setup Jenkins seed job.
// Run from a Job DSL seed job on Setup Jenkins.
// Use the public DeployHub repository by default; a seed job can still override it.
def repoUrl = binding.variables.get('DEPLOYHUB_REPO_URL')?.toString()?.trim() ?: 'https://github.com/rainasinngh/deploy-hub.git'
def repoCredentialId = binding.variables.get('DEPLOYHUB_REPO_CREDENTIAL_ID')?.toString()?.trim()
def repoBranch = binding.variables.get('DEPLOYHUB_REPO_BRANCH')?.toString()?.trim() ?: '*/main'

if (!repoUrl) {
    throw new IllegalArgumentException('Pass DEPLOYHUB_REPO_URL to the seed job.')
}

// Register the parameterized setup pipeline that accepts DeployHub onboarding requests.
pipelineJob('setup-trigger') {
    description('Provision application environments and create Delivery Jenkins jobs through DeployHub ops automation.')
    parameters {
        stringParam('DEPLOYHUB_REQUEST_ID', '', 'DeployHub onboarding request id')
        stringParam('PROJECT_NAME', '', 'Application name')
        stringParam('STACK', '', 'Detected application stack')
        stringParam('REPOSITORY_URL', '', 'Bitbucket repository URL')
        stringParam('BITBUCKET_CREDENTIAL_ID', '', 'Jenkins credential id for the application repository')
        stringParam('DEPLOYHUB_BASE_URL', '', 'DeployHub API base URL reachable from Setup Jenkins')
        stringParam('DELIVERY_JENKINS_URL', '', 'Delivery Jenkins URL reachable from Setup Jenkins')
        textParam('REQUEST_JSON', '{}', 'Authoritative onboarding request JSON')
    }
    definition {
        cpsScm {
            scm {
                git {
                    remote {
                        url(repoUrl)
                        if (repoCredentialId) credentials(repoCredentialId)
                    }
                    branch(repoBranch)
                }
            }
            scriptPath('ops/jenkins/setup-trigger.Jenkinsfile')
            lightweight(true)
        }
    }
}
