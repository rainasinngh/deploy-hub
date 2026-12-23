import groovy.json.JsonSlurperClassic

// Read and validate the onboarding payload and repository credential supplied by the seed job.
def rawRequest = binding.variables.get('REQUEST_JSON')?.toString()
def bitbucketCredentialId = binding.variables.get('BITBUCKET_CREDENTIAL_ID')?.toString()?.trim()
if (!rawRequest || !bitbucketCredentialId) {
    throw new IllegalArgumentException('REQUEST_JSON and BITBUCKET_CREDENTIAL_ID are required.')
}
if (!(bitbucketCredentialId ==~ /[A-Za-z0-9_.-]{1,128}/)) {
    throw new IllegalArgumentException('BITBUCKET_CREDENTIAL_ID contains unsupported characters.')
}

def request = new JsonSlurperClassic().parseText(rawRequest)
def project = request.project ?: [:]
def environments = request.environments ?: []
if (!project.name || !project.repoUrl || !environments) {
    throw new IllegalArgumentException('Request requires project.name, project.repoUrl, and environments.')
}

// Normalize application names for Jenkins folder and job IDs.
def slug = { value ->
    value.toString().toLowerCase().trim().replaceAll(/[^a-z0-9]+/, '-').replaceAll(/^-+|-+$/, '').replaceAll(/-{2,}/, '-')
}
def folderName = slug(project.name)
if (!folderName) throw new IllegalArgumentException('Project name does not produce a valid Jenkins folder.')

// Create one folder per application to keep its environment jobs together.
folder(folderName) {
    displayName(project.name.toString())
    description("DeployHub application: ${project.name}")
}

// Create or update a pipeline job for each requested deployment environment.
environments.each { target ->
    def envName = target.name?.toString()
    def branchName = target.branch?.toString()
    if (!(envName in ['QA', 'UAT', 'PROD', 'QA-SAAS'])) {
        throw new IllegalArgumentException("Unsupported environment '${envName}'.")
    }
    if (!branchName || branchName.startsWith('-') || branchName.contains('..') || !(branchName ==~ '[A-Za-z0-9_./-]{1,200}')) {
        throw new IllegalArgumentException("Invalid Git branch for ${envName}.")
    }
    def projectSlug = slug(project.name)
    def pipelineName = "${projectSlug}-${envName}"
    pipelineJob("${folderName}/${pipelineName}") {
        displayName("${project.name} · ${envName}")
        description("Deploys ${project.name} from ${branchName} to ${envName}. Managed by DeployHub.")
        definition {
            cpsScm {
                scm {
                    git {
                        remote {
                            url(project.repoUrl.toString())
                            credentials(bitbucketCredentialId)
                        }
                        branch(branchName)
                    }
                }
                scriptPath('Jenkinsfile')
                lightweight(true)
            }
        }
    }
}
