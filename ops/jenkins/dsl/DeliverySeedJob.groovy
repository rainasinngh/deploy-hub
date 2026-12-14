// Run from a Job DSL seed job on Delivery Jenkins.
def repoUrl = binding.variables.get('DEPLOYHUB_REPO_URL')?.toString()?.trim()
def repoCredentialId = binding.variables.get('DEPLOYHUB_REPO_CREDENTIAL_ID')?.toString()?.trim()
def repoBranch = binding.variables.get('DEPLOYHUB_REPO_BRANCH')?.toString()?.trim() ?: '*/main'

if (!repoUrl || !repoCredentialId) {
    throw new IllegalArgumentException('Pass DEPLOYHUB_REPO_URL and DEPLOYHUB_REPO_CREDENTIAL_ID to the seed job.')
}

pipelineJob('deployhub-delivery-seed') {
    description('Creates or updates per-application environment jobs from a DeployHub request.')
    parameters {
        textParam('REQUEST_JSON', '{}', 'Authoritative DeployHub request JSON')
        stringParam('BITBUCKET_CREDENTIAL_ID', '', 'Jenkins credential id for application repositories')
    }
    definition {
        cpsScm {
            scm {
                git {
                    remote {
                        url(repoUrl)
                        credentials(repoCredentialId)
                    }
                    branch(repoBranch)
                }
            }
            scriptPath('ops/jenkins/delivery-seed.Jenkinsfile')
            lightweight(true)
        }
    }
}
