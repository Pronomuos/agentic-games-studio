resource "yandex_vpc_security_group" "games" {
  name       = "flumen-games-sg"
  network_id = yandex_vpc_network.games.id

  ingress {
    protocol       = "TCP"
    description    = "SSH"
    port           = 22
    v4_cidr_blocks = [var.ssh_cidr_allow]
  }

  ingress {
    protocol       = "TCP"
    description    = "HTTP"
    port           = 80
    v4_cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    protocol       = "TCP"
    description    = "HTTPS"
    port           = 443
    v4_cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    protocol       = "ANY"
    description    = "Egress"
    v4_cidr_blocks = ["0.0.0.0/0"]
  }
}
