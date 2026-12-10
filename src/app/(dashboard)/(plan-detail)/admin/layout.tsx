// Same sub-admin redirect as every other admin page. Plan pages sit outside the role loading.tsx
// boundaries (like (kb-detail)) so their redirects and notFound() work: a loading.tsx above a page
// streams a 200 before the page runs.
export { default } from '../../admin/layout'
