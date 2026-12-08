// CI của StockSenseVN: test, build web, migrate và chạy thử API trên database tạm. KHÔNG deploy.
// Không cần .env hay mật khẩu. Chạy trên agent cô lập (nhãn ci-linux).
// Bản pilot: chưa có khối triggers. Polling được thêm bằng commit riêng sau khi pilot đạt.
pipeline {
  agent { label 'ci-linux' }

  options {
    skipDefaultCheckout()
    timeout(time: 20, unit: 'MINUTES')   // tạm, chốt sau khi đo cold build
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '20', artifactNumToKeepStr: '5'))
  }

  environment {
    CI = 'true'
    TZ = 'Asia/Ho_Chi_Minh'   
  }

  stages {
    stage('Lấy code') {
      steps {
        deleteDir()
        script {
          def scmInfo = checkout scm
          echo "repo=${scmInfo.GIT_URL} nhánh=${scmInfo.GIT_BRANCH} sha=${scmInfo.GIT_COMMIT}"
        }
        sh 'git rev-parse HEAD && node --version && npm --version && /usr/lib/postgresql/18/bin/postgres --version'
      }
    }
    stage('Cài thư viện') {
      steps { sh 'npm ci --no-audit --no-fund' }
    }
    stage('Kho tri thức') {
      // Schemas, content hashes, approvals and publication of the chat knowledge store; any error fails the build.
      steps { sh 'npm run kb:validate' }
    }
    stage('Test') {
      steps {
        sh 'npx vitest run --reporter=default --reporter=junit --outputFile.junit=reports/junit.xml'
      }
      post {
        always { junit testResults: 'reports/junit.xml', allowEmptyResults: false }
      }
    }
    stage('Build web') {
      steps { sh 'npm run build:web' }
    }
    stage('Migrate và smoke test') {
      steps { sh 'bash ci/smoke.sh' }
    }
    stage('Verification harness') {
      // docs/verification/README.md: chat over HTTP on a throwaway PostgreSQL, fake LLM only. chat-ui (browser) and
      // chat-live (LM Studio) are not run here: the agent has no cached Chromium and no route to LM Studio.
      steps {
        sh 'bash ci/verify.sh doctor'
        sh 'bash ci/verify.sh run chat-rules'
        sh 'bash ci/verify.sh run chat-agent-fallback'
        // Negative control: tampered data must make the harness fail with exit 1; 0 or 2 fails the build.
        sh 'rc=0; bash ci/verify.sh run chat-rules --negative-control || rc=$?; test "$rc" = 1'
      }
      post {
        always { archiveArtifacts artifacts: '.verify-runs/**', allowEmptyArchive: true }
      }
    }
  }

  post {
    success { archiveArtifacts artifacts: 'apps/web/dist/**' }
  }
}
