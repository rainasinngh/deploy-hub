pipeline {
    agent any

    options {
        timestamps()
        timeout(time: 10, unit: 'MINUTES')
        disableConcurrentBuilds()
        buildDiscarder(logRotator(numToKeepStr: '20'))
    }

    parameters {
        text(name: 'REQUEST_JSON', defaultValue: '{}', description: 'DeployHub setup request')
        string(name: 'BITBUCKET_CREDENTIAL_ID', defaultValue: '', description: 'Jenkins credential id for application repositories')
    }

    stages {
        stage('Validate request') {
            steps {
                script {
                    if (!params.REQUEST_JSON?.trim() || params.REQUEST_JSON.trim() == '{}') {
                        error('REQUEST_JSON is required.')
                    }
                    def request = new groovy.json.JsonSlurperClassic().parseText(params.REQUEST_JSON)
                    if (!request.project?.name || !request.project?.repoUrl || !request.environments) {
                        error('Request must contain project details and at least one environment.')
                    }
                    if (!params.BITBUCKET_CREDENTIAL_ID?.trim()) {
                        error('BITBUCKET_CREDENTIAL_ID is required.')
                    }
                }
            }
        }

        stage('Create application jobs') {
            steps {
                checkout scm
                jobDsl(
                    targets: 'ops/jenkins/dsl/DeliveryJobs.groovy',
                    additionalParameters: [
                        REQUEST_JSON: params.REQUEST_JSON,
                        BITBUCKET_CREDENTIAL_ID: params.BITBUCKET_CREDENTIAL_ID
                    ],
                    removedJobAction: 'IGNORE',
                    removedViewAction: 'IGNORE',
                    lookupStrategy: 'JENKINS_ROOT'
                )
            }
        }
    }
}
