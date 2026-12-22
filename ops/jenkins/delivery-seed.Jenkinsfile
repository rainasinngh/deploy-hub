pipeline {
    // Seed jobs may run on any available Delivery Jenkins controller agent.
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
                    // Fail before generating jobs when the payload or repository credential is incomplete.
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
                // Job DSL translates each requested environment into a Bitbucket-backed pipeline job.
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
