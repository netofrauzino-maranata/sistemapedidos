import type { ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Layout } from './components/Layout'
import { useAuth } from './lib/auth'
import { supabaseConfigurado } from './lib/supabase'
import Catalogo from './pages/Catalogo'
import ClienteForm from './pages/ClienteForm'
import LayoutCliente from './pages/LayoutCliente'
import Clientes from './pages/Clientes'
import Empresa from './pages/Empresa'
import Entrada from './pages/Entrada'
import Estoque from './pages/Estoque'
import ExportarNfe from './pages/ExportarNfe'
import IntegracaoVE from './pages/IntegracaoVE'
import Inicio from './pages/Inicio'
import Login, { AguardandoLiberacao } from './pages/Login'
import Mais from './pages/Mais'
import PedidoDetalhe from './pages/PedidoDetalhe'
import PedidoForm from './pages/PedidoForm'
import Pedidos from './pages/Pedidos'
import ProdutoForm from './pages/ProdutoForm'
import Produtos from './pages/Produtos'
import Relatorios from './pages/Relatorios'
import Usuarios from './pages/Usuarios'
import TabelasPreco from './pages/TabelasPreco'
import Impressora from './pages/Impressora'
import Carga from './pages/Carga'
import Categorias from './pages/Categorias'
import EditarCatalogo from './pages/EditarCatalogo'
import CatalogoCliente from './pages/CatalogoCliente'
import PedidosCatalogo from './pages/PedidosCatalogo'
import EntradasHistorico from './pages/EntradasHistorico'
import ContasReceber from './pages/ContasReceber'
import Motorista from './pages/Motorista'

function SoGestor({ children }: { children: ReactNode }) {
  const { gestor } = useAuth()
  return gestor ? <>{children}</> : <Navigate to="/" replace />
}

export default function App() {
  const { session, perfil, carregando } = useAuth()
  const local = useLocation()

  if (!supabaseConfigurado) {
    return (
      <div className="p-6 text-center">
        <h1 className="text-xl font-bold">Configuração pendente</h1>
        <p className="mt-2 text-stone-600">Preencha VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY (veja .env.example).</p>
      </div>
    )
  }
  // catálogo online do cliente: público, sem login
  if (local.pathname.startsWith('/c/') || local.pathname === '/loja') {
    return <Routes><Route path="/c/:token" element={<CatalogoCliente />} /><Route path="/loja" element={<CatalogoCliente />} /></Routes>
  }
  if (carregando) return <div className="flex h-full items-center justify-center text-marca-700">Carregando...</div>
  if (!session) return <Login />
  if (perfil && !perfil.ativo) return <AguardandoLiberacao />
  // motorista: só a rota de entrega, mais nada
  if (perfil?.papel === 'motorista') return <Motorista />

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Inicio />} />
        <Route path="pedidos" element={<Pedidos />} />
        <Route path="pedidos/novo" element={<PedidoForm />} />
        <Route path="pedidos/:id" element={<PedidoDetalhe />} />
        <Route path="pedidos/:id/editar" element={<PedidoForm />} />
        <Route path="clientes" element={<Clientes />} />
        <Route path="clientes/novo" element={<ClienteForm />} />
        <Route path="clientes/:id" element={<ClienteForm />} />
        <Route path="clientes/:id/layout" element={<LayoutCliente />} />
        <Route path="produtos" element={<Produtos />} />
        <Route path="produtos/novo" element={<SoGestor><ProdutoForm /></SoGestor>} />
        <Route path="produtos/:id" element={<ProdutoForm />} />
        <Route path="catalogo" element={<Catalogo />} />
        <Route path="relatorios" element={<Relatorios />} />
        <Route path="mais" element={<Mais />} />
        <Route path="estoque" element={<SoGestor><Estoque /></SoGestor>} />
        <Route path="estoque/entrada" element={<SoGestor><Entrada /></SoGestor>} />
        <Route path="estoque/entradas" element={<SoGestor><EntradasHistorico /></SoGestor>} />
        <Route path="catalogo-pedidos" element={<PedidosCatalogo />} />
        <Route path="carga" element={<SoGestor><Carga /></SoGestor>} />
        <Route path="receber" element={<SoGestor><ContasReceber /></SoGestor>} />
        <Route path="exportar-nfe" element={<SoGestor><ExportarNfe /></SoGestor>} />
        <Route path="integracao-ve" element={<SoGestor><IntegracaoVE /></SoGestor>} />
        <Route path="config/empresa" element={<SoGestor><Empresa /></SoGestor>} />
        <Route path="config/usuarios" element={<SoGestor><Usuarios /></SoGestor>} />
        <Route path="config/impressora" element={<Impressora />} />
        <Route path="config/categorias" element={<SoGestor><Categorias /></SoGestor>} />
        <Route path="config/catalogo" element={<SoGestor><EditarCatalogo /></SoGestor>} />
        <Route path="config/tabelas" element={<SoGestor><TabelasPreco /></SoGestor>} />
        <Route path="config/tabelas/:id" element={<SoGestor><TabelasPreco /></SoGestor>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
